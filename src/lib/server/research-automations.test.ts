import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import type { ResearchAutomationInput } from "./research-automations.ts";

const envBefore = { ...process.env };
const root = await mkdtemp(path.join(os.tmpdir(), "cave-research-"));
const socket = process.platform === "win32" ? `\\\\.\\pipe\\cave-research-${process.pid}` : path.join(root, "coven.sock");
process.env.COVEN_HOME = root;
process.env.COVEN_CAVE_HOME = path.join(root, "cave");
process.env.COVEN_SOCKET = socket;
const { createResearchAutomation, getResearchAutomation, listResearchAutomationRuns, updateResearchAutomation } =
  await import("./research-automations.ts");

type Command = {
  command: string; adoptionKey: string; expectedRevision?: number;
  payload: { definition?: { lifecycleState: string; trigger: object; action: object; binding: { familiarId: string } } };
};
type Stored = { status: "ACTIVE" | "PAUSED" | "DISABLED"; revision: number; tombstonedAt: string | null };

const stored = (patch: Partial<Stored> = {}): Stored => ({ status: "ACTIVE", revision: 4, tombstonedAt: null, ...patch });
const lifecycle = { "definition.revise.v1": "PAUSED", "definition.pause.v1": "PAUSED", "definition.activate.v1": "ACTIVE" } as const;
let daemon: { automation: Stored | null; frozen: boolean; refusal: string | null; runs: object[]; commands: Command[] };
beforeEach(() => { daemon = { automation: stored(), frozen: false, refusal: null, runs: [], commands: [] }; });

const capabilities = { capabilities: [{
  id: "coven.automations", label: "Automations", adapter: "coven-daemon", status: "available", policy: "allow",
  actions: [
    "coven.automations.command.v1", "coven.automations.runs",
    ...["get", "create", "revise", "pause", "activate"].map((name) => `coven.automations.definition.${name}.v1`),
  ],
  variantNegotiation: {
    version: 1, contractProfile: "coven.automations.v1", description: "Fixture",
    supported: {
      triggers: [{ variant: "schedule", version: 1 }], conditions: [], actions: [{ variant: "familiarInvocation", version: 1 }],
      triggerPolicies: [], deliveryPolicies: [], retentionPolicies: [],
    },
    experimental: [], refused: [], negotiationRules: [],
  },
}] };

function runCommand(action: string, envelope: Command): [number, object] {
  daemon.commands.push(envelope);
  const { command, adoptionKey } = envelope;
  const base = { schemaVersion: "coven.automations.v1", command, adoptionKey };
  if (daemon.refusal) {
    const error = { code: daemon.refusal, httpStatus: 409, message: "refused", retryable: false, currentRevision: 6 };
    return [409, { action, ok: false, accepted: false, status: "rejected", result: { ...base, outcome: "rejected", error } }];
  }
  const revision = (envelope.expectedRevision ?? 0) + 1;
  if (!daemon.frozen && command in lifecycle) {
    daemon.automation = stored({ status: lifecycle[command as keyof typeof lifecycle], revision });
  }
  return [200, { action, ok: true, accepted: true, status: "completed", result: { ...base, outcome: "committed", revision, result: {} } }];
}

function readAction(action: string, id: string): [number, object] {
  const { automation, runs } = daemon;
  const routine = automation && {
    schemaVersion: 1, id, name: "Research", status: automation.status, rrule: "FREQ=DAILY;BYHOUR=9", timezone: "UTC",
    misfire: "latest", overlap: "forbid", timeoutMinutes: 60, runtime: "coven-code", prompt: "Look again",
  };
  const payload = action === "coven.automations.runs" ? { runs }
    : automation ? { routine, revision: automation.revision, tombstonedAt: automation.tombstonedAt } : { routine: null };
  return [200, { action, ok: true, accepted: true, status: "completed", event: { kind: "automations.changed", action, payload } }];
}

const server = http.createServer(async (request, response) => {
  let text = "";
  for await (const chunk of request) text += chunk;
  const body = text ? JSON.parse(text) : null;
  const [status, answer] = !body ? [200, capabilities]
    : body.envelope ? runCommand(body.action, body.envelope) : readAction(body.action, body.id);
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(answer));
});
await new Promise<void>((resolve) => server.listen(socket, resolve));
after(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  process.env = envBefore;
  await rm(root, { recursive: true, force: true });
});

const context = { missionId: "mission-1", automationId: "weekly", adoptionKey: "research-command-1" };
const input: ResearchAutomationInput = {
  name: "Research", rrule: "RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0", timezone: "UTC", prompt: "Look again",
  cwds: ["/work/mission"], tags: ["research-mission:mission-1"], familiars: ["sage"],
  model: "", reasoningEffort: "", executionEnvironment: "", skillPath: null,
};

test("a new research schedule is created paused, with the reviewed schedule, folder and familiar", async () => {
  const created = await createResearchAutomation(input, context);
  assert.deepEqual(created, { id: "weekly", revision: 2, status: "PAUSED", rrule: "RRULE:FREQ=DAILY;BYHOUR=9" });
  assert.deepEqual(daemon.commands.map(({ command, payload }) => [command, payload.definition?.lifecycleState]), [
    ["definition.create.v1", "draft"],
    ["definition.revise.v1", "paused"],
  ]);
  assert.notEqual(daemon.commands[0].adoptionKey, daemon.commands[1].adoptionKey);
  for (const { payload } of daemon.commands) {
    assert.deepEqual(payload.definition?.trigger, {
      variant: "schedule", version: 1, schedule: { rrule: "FREQ=DAILY;BYHOUR=9", timezone: "UTC" },
    });
    assert.deepEqual(payload.definition?.action, {
      variant: "familiarInvocation", version: 1, prompt: "Look again", cwd: "/work/mission",
    });
    assert.equal(payload.definition?.binding.familiarId, "sage");
  }
});

test("a schedule Coven could not run as asked is refused before anything is sent", async () => {
  const cases: [Partial<ResearchAutomationInput>, string][] = [
    [{ cwds: ["/one", "/two"] }, "unsupported-research-automation-fields"],
    [{ familiars: [] }, "unsupported-research-automation-fields"],
    [{ reasoningEffort: "high" }, "unsupported-research-automation-fields"],
    [{ skillPath: "/skill" }, "unsupported-research-automation-fields"],
    [{ tags: ["research-mission:another"] }, "mission-correlation-mismatch"],
    [{ rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=30" }, "unsupported-research-schedule"],
    [{ timezone: "local" }, "research-timezone-unresolved"],
  ];
  for (const [patch, code] of cases) {
    await assert.rejects(createResearchAutomation({ ...input, ...patch }, context), { code, definitiveRejection: true }, code);
  }
  for (const wrong of [undefined, { ...context, automationId: "../weekly" }, { ...context, adoptionKey: "" }]) {
    await assert.rejects(createResearchAutomation(input, wrong), { code: "research-automation-contract-required" });
  }
  assert.deepEqual(daemon.commands, []);
});

test("a refused create is final, unless the same request was already used", async () => {
  for (const [refusal, definitiveRejection] of [["REVISION_CONFLICT", true], ["ADOPTION_REPLAY_MISMATCH", false]] as const) {
    daemon.refusal = refusal;
    await assert.rejects(createResearchAutomation(input, context), { code: refusal, definitiveRejection, currentRevision: 6 });
  }
});

test("a missing or deleted schedule reads as none, and a disabled one is refused", async () => {
  daemon.automation = null;
  assert.equal(await getResearchAutomation("weekly"), null);
  daemon.automation = stored({ tombstonedAt: "2026-06-15T12:00:00Z" });
  assert.equal(await getResearchAutomation("weekly"), null);
  daemon.automation = stored({ status: "DISABLED" });
  await assert.rejects(getResearchAutomation("weekly"), { code: "automation-disabled" });
});

test("pausing and resuming report what Coven now holds", async () => {
  const paused = await updateResearchAutomation("weekly", { status: "PAUSED" }, { ...context, expectedRevision: 4 });
  assert.deepEqual([paused.status, paused.revision], ["PAUSED", 5]);
  const resumed = await updateResearchAutomation("weekly", { status: "ACTIVE" }, { ...context, expectedRevision: 5 });
  assert.deepEqual([resumed.status, resumed.revision], ["ACTIVE", 6]);

  daemon.frozen = true;
  await assert.rejects(updateResearchAutomation("weekly", { status: "PAUSED" }, { ...context, expectedRevision: 6 }), {
    code: "automation-stale-after-command",
  });
});

test("a change without the reviewed revision, or to anything but on and off, is not sent", async () => {
  for (const [id, expectedRevision] of [["other", 4], ["weekly", 0], ["weekly", 1.5]] as const) {
    await assert.rejects(updateResearchAutomation(id, { status: "PAUSED" }, { ...context, expectedRevision }), {
      code: "research-automation-revision-required",
    });
  }
  const renamed = { status: "PAUSED" as const, name: "Renamed" };
  for (const patch of [{}, renamed]) {
    await assert.rejects(updateResearchAutomation("weekly", patch, { ...context, expectedRevision: 4 }), {
      code: "unsupported-research-automation-patch",
    });
  }
  assert.deepEqual(daemon.commands, []);
});

test("run history leaves out what a run does not have and refuses a state it cannot show", async () => {
  const run = {
    id: "run-1", automationId: "weekly", occurrenceId: null, sessionId: null, familiarId: "sage", runtime: null,
    status: "succeeded", exitCode: 0, logJson: null, outputCommit: null, startedAt: "2026-06-15T09:00:00Z",
    finishedAt: null, receiptId: null, attempts: [], automationRevision: 4, definitionDigest: null,
    authorityProfile: null, timeoutAt: null,
  };
  daemon.runs = [run];
  assert.deepEqual(await listResearchAutomationRuns("weekly"), [{
    id: "run-1", automationId: "weekly", runtime: "", status: "succeeded", startedAt: "2026-06-15T09:00:00Z",
    exitCode: 0, familiarId: "sage",
  }]);
  daemon.runs = [{ ...run, status: "timed_out" }];
  await assert.rejects(listResearchAutomationRuns("weekly"), { code: "unsupported-research-run-status" });
});
