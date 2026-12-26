import { createHash, createHmac, randomBytes } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { previewSchedule } from "../automations/schedule-preview.ts";
import { implicitNativeInferenceRoute } from "../inference-routes.ts";
import { bindingFor } from "../cave-config.ts";
import { familiarWorkspace } from "../coven-paths.ts";
import { callDaemonTarget } from "../coven-daemon.ts";
import { systemCommandExists } from "../mcp-doctor.ts";
import type { FlowDoc } from "../flow/flow-doc.ts";
import { schedulePlan, type WorkflowReview, type ActivationCommand } from "../flow/workflow-activation.ts";
import { loadVisibleFamiliarRoster } from "./familiar-roster";
import { draftFromRoutine, createRoutineDraft } from "./automation-consumer-commands.ts";
import { readAutomationDefinitionSnapshot } from "./automation-definition-snapshot.ts";
import { createAutomationCommandClient, createAutomationReadClient } from "./coven-automations-sdk.ts";
import { FlowConflict, loadFlow, linkAutomation, withFlowLock } from "./flow-store.ts";

const secret = randomBytes(32);
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const stale = "This review changed. Refresh and check the saved workflow and automation again.";

async function proposalFor(doc: FlowDoc): Promise<NonNullable<WorkflowReview["proposal"]> | string> {
  const plan = schedulePlan(doc);
  if (typeof plan === "string") return plan;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(plan.familiarId)) return "Choose a valid familiar and save again.";
  const roster = await loadVisibleFamiliarRoster();
  if (!roster.ok || roster.target.mode !== "local") return "Connect to your local Coven daemon and refresh.";
  const live = await callDaemonTarget<{ id: string }[]>(roster.target, { path: "/api/v1/familiars" });
  if (!live.ok || !live.data?.some(f => f.id === plan.familiarId) || !roster.roster.some(f => f.id === plan.familiarId)) {
    return "This familiar is unavailable. Choose an available familiar and save again.";
  }
  const binding = bindingFor(roster.config, plan.familiarId);
  const runtime = binding.harness;
  if (binding.runtime?.kind !== "local" || !["codex", "claude", "copilot"].includes(runtime) || !await systemCommandExists(runtime)) {
    return "Choose a familiar with an installed local Codex, Claude or Copilot runtime.";
  }
  if (binding.hasInvalidInferenceRouteBinding || binding.inferenceRouteId !== implicitNativeInferenceRoute(runtime).id) {
    return "This familiar uses a custom or unavailable inference route. Choose a local runtime with its default route.";
  }
  const cwd = await realpath(await familiarWorkspace(plan.familiarId)).catch(() => null);
  if (!cwd || !(await stat(cwd)).isDirectory()) return "Restore the familiar’s workspace and refresh.";
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!timezone || timezone === "local") return "Set an explicit system time zone and refresh.";
  return { ...plan, name: doc.name, cwd, timezone, runtime, ...(binding.model ? { model: binding.model } : {}) };
}

async function inspect(doc: FlowDoc) {
  const id = "workflow-" + digest(doc.id).slice(0, 32);
  const client = createAutomationReadClient(undefined, { shareCapabilities: true });
  const [cap, snapshot] = await Promise.all([client.capabilities(), readAutomationDefinitionSnapshot(id)]);
  const { routine, definition } = snapshot;
  if (snapshot.tombstonedAt || (routine && !routine.tags?.includes(id))) throw new FlowConflict("This automation identity is unavailable. Save a new copy.");
  const review: WorkflowReview = {
    id, updatedAt: doc.updatedAt, revision: snapshot.revision ?? 0, current: false, token: "",
    status: !routine ? "absent" : definition?.lifecycleState === "draft" ? "draft"
      : routine.status === "ACTIVE" ? "active" : routine.status === "DISABLED" ? "disabled" : "paused",
  };
  if (routine) {
    const { name, familiarId, runtime, rrule, timezone, prompt } = routine;
    review.previous = { name, familiarId, runtime, rrule, timezone, prompt };
  }
  const proposed = await proposalFor(doc).catch(() => "Couldn’t verify this familiar. Reconnect to Coven and refresh.");
  if (typeof proposed === "string") review.problem = proposed;
  else if (review.status === "disabled") review.problem = "This automation is permanently deactivated. Save a new copy to start another.";
  else if (cap.status !== "available" || cap.policy !== "allow" ||
      !cap.variantNegotiation.supported.triggers.some(t => t.variant === "schedule") ||
      !cap.variantNegotiation.supported.actions.some(a => a.variant === "familiarInvocation") ||
      !["create","revise","activate","pause","disable"].every(action => cap.actions.includes("coven.automations.definition." + action + ".v1"))) {
    review.problem = "Coven has not authorized the required schedule and lifecycle commands. Check local daemon access.";
  } else {
    const preview = previewSchedule(proposed.rrule, proposed.timezone, Date.now(), { count: 1, horizonDays: 15 });
    if (preview.kind !== "parsed" || !preview.occurrences.length) review.problem = "Check your time zone and schedule. No upcoming time could be verified.";
    else {
      review.proposal = proposed;
      review.nextSlot = preview.occurrences[0].at;
    }
  }
  const draft = review.proposal && {
    ...review.proposal, id, status: "PAUSED" as const, timeoutMinutes: 10,
    tags: [id, "saved-" + digest(doc).slice(0, 32)],
  };
  const desired = draft && draftFromRoutine(draft);
  if (routine && desired) {
    if (!definition) review.problem = "Coven couldn’t verify the complete definition. Inspect it in Routines before proceeding.";
    else {
      const { integrity: _digest, revision: _revision, lifecycleState: _state, ...actual } = definition;
      review.current = isDeepStrictEqual(actual, desired);
      if (!review.current && routine.status === "ACTIVE") review.problem = "Pause the current automation before replacing it. Until then it keeps running the previous revision.";
    }
  }
  const fingerprint = digest([doc, snapshot, desired, review.problem, review.nextSlot]);
  review.token = createHmac("sha256", secret).update(fingerprint).digest("hex");
  return { review, draft, desired, fingerprint };
}

async function saved(id: string) {
  const doc = await loadFlow(id);
  if (!doc || doc.id !== id) throw new FlowConflict("Reopen the saved workflow from Routines.");
  return doc;
}

export async function workflowReview(flowId: string) {
  const { review } = await inspect(await saved(flowId));
  if (!review.revision) return review;
  const client = createAutomationReadClient(undefined, { shareCapabilities: true });
  await Promise.all([
    client.health(review.id).then(({ health }) => {
      review.health = { nextDueAt: health.nextDueAt, consecutiveFailures: health.consecutiveFailures, quarantined: health.quarantinedAt !== null };
    }).catch(() => undefined),
    client.runHistory(review.id, { limit: 1 }).then(({ data }) => {
      review.last = data.length ? { status: data[0].status, at: data[0].startedAt } : null;
    }).catch(() => undefined),
  ]);
  return review;
}

export function confirmWorkflow(flowId: string, command: ActivationCommand, token: string) {
  return withFlowLock(async () => {
    const doc = await saved(flowId);
    const { review, draft, desired, fingerprint } = await inspect(doc);
    if (token !== review.token) throw new FlowConflict(stale);
    const { id, status } = review;
    const client = createAutomationCommandClient();
    let revision = review.revision;
    const context = (operation: string) => ({
      adoptionKey: "workflow-" + operation + "-" + fingerprint, principalId: "cave",
      intent: operation + " reviewed workflow",
    });
    if (command === "activate") {
      if (!draft || !desired || review.problem || status === "active" || status === "disabled") throw new FlowConflict(stale);
      if (!revision) {
        revision = await createRoutineDraft(draft, context("create"));
      } else if (!review.current || status === "draft") {
        const revised = await client.revise(id, revision, { ...desired, lifecycleState: "paused" }, context("revise"));
        if (revised.outcome === "rejected") throw new FlowConflict("Coven refused the revision. Refresh and check the automation.");
        revision = revised.revision;
      }
      await linkAutomation(flowId, id);
      // Never activate a newer or externally edited revision after a multi-command handoff.
      const next = await inspect(await saved(flowId));
      if (!next.review.current || next.review.nextSlot !== review.nextSlot || next.review.problem || next.review.revision !== revision ||
          !isDeepStrictEqual(desired, next.desired) || next.review.status !== "paused") throw new FlowConflict(stale);
    } else if (!revision || status === "disabled" || (command === "pause" && status !== "active")) {
      throw new FlowConflict(stale);
    }
    const result = await client[command](id, revision, context(command));
    if (result.outcome === "rejected") throw new FlowConflict("Coven refused this change. Refresh and check the automation in Routines.");
    return result.revision;
  });
}
