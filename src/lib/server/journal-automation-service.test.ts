// @ts-nocheck
// /api/journal/automation logic against an injected daemon transport — no
// real daemon, and a throwaway COVEN_HOME for the routine's journal dir.
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { computeDefinitionDigest } from "@opencoven/coven-client";

const root = await mkdtemp(path.join(os.tmpdir(), "cave-journal-automation-"));
process.env.COVEN_HOME = root;

const service = await import("./journal-automation-service.ts");
const { journalRoutineId } = await import("../journal-automation.ts");

test.after(async () => {
  delete process.env.COVEN_HOME;
  await rm(root, { recursive: true, force: true });
});

function okPayload(payload) {
  return {
    ok: true,
    status: 200,
    data: { ok: true, accepted: true, action: "x", status: "completed", event: { kind: "k", action: "x", payload } },
  };
}

/** A tiny in-memory automations daemon. */
function fakeDaemon({ routines = [], runs = {}, offline = false, reject = null, runOutcome = null } = {}) {
  const store = new Map(routines.map((r) => [r.id, { schemaVersion: 1, name: "Daily reflection", status: "PAUSED", rrule: "FREQ=DAILY;BYHOUR=8", timezone: "UTC", misfire: "latest", overlap: "forbid", timeoutMinutes: 10, runtime: "coven-code", familiarId: "astra", prompt: "Reflect", tags: [], ...r }]));
  const documents = new Map();
  const revisions = new Map(routines.map((r) => [r.id, r.revision ?? 1]));
  const calls = [];
  const transport = async (request) => {
    calls.push(request.body);
    if (offline) return { ok: false, status: 0, data: null, error: "daemon unavailable: connect ECONNREFUSED" };
    const { action, ...params } = request.body;
    if (reject && reject.action === action) {
      return { ok: true, status: 200, data: { ok: true, accepted: false, action, status: "rejected", reason: reject.reason } };
    }
    switch (action) {
      case "coven.automations.list":
        return okPayload({ routines: [...store.values()] });
      case "coven.automations.create": {
        const routine = { ...params.definition };
        store.set(routine.id, routine);
        revisions.set(routine.id, 1);
        return okPayload({ routine });
      }
      // Edits go through Coven's versioned revise at the revision just read.
      case "coven.automations.definition.get.v1":
        return okPayload(store.has(params.id)
          ? { routine: store.get(params.id), revision: revisions.get(params.id), tombstonedAt: null }
          : { routine: null });
      case "coven.automations.definition.revise.v1": {
        const routine = { ...params.definition };
        if (params.expectedRevision !== revisions.get(routine.id)) {
          return { ok: false, status: 409, data: { ok: false, accepted: false, action, status: "rejected", reason: "conflict",
            error: { code: "REVISION_CONFLICT", currentRevision: revisions.get(routine.id) } } };
        }
        store.set(routine.id, routine);
        revisions.set(routine.id, params.expectedRevision + 1);
        return okPayload({ outcome: "committed", revision: params.expectedRevision + 1, result: { routine, revision: params.expectedRevision + 1 } });
      }
      case "coven.automations.run.get.v1": {
        const run = Object.values(runs).flat().find(run => run.id === params.id);
        return okPayload({ run: run ? {
          automationRevision: 1, occurrenceId: "occ-" + run.id, sessionId: null, familiarId: null,
          runtime: null, exitCode: null, logJson: null, outputCommit: null, finishedAt: null,
          receiptId: null, attempts: [], definitionDigest: null, authorityProfile: null, timeoutAt: null, ...run,
        } : null });
      }
      case "coven.automations.runs":
        return okPayload({ runs: runs[params.id] ?? [] });
      case "coven.automations.run":
        return okPayload(runOutcome ?? { runId: "run-1", status: "running", sessionId: "s-1" });
      default:
        return okPayload({ error: `unknown action ${action}` });
    }
  };
  const readTransport = async (request) => {
    if (offline) return { ok: false, status: 0, data: null };
    if (request.method === "GET") return { ok: true, status: 200, data: Buffer.from(JSON.stringify({ capabilities: [{
      id: "coven.automations", label: "Automations", adapter: "coven-daemon", status: "available", policy: "allow",
      actions: ["coven.automations.definition.get.v1", "coven.automations.runs", "coven.automations.run.get.v1", "coven.automations.command.v1", "coven.automations.definition.create.v1", "coven.automations.definition.revise.v1", "coven.automations.definition.pause.v1"],
      variantNegotiation: { version: 1, contractProfile: "coven.automations.v1", description: "Fixture",
        supported: { triggers: [], conditions: [], actions: [], triggerPolicies: [], deliveryPolicies: [], retentionPolicies: [] },
        experimental: [], refused: [], negotiationRules: [] },
    }] })) };
    if (request.body.action === "coven.automations.command.v1") {
      calls.push(request.body);
      const { command, adoptionKey, expectedRevision, payload } = request.body.envelope;
      const id = payload.definition?.automationId ?? payload.automationId;
      const conflict = command !== "definition.create.v1" && expectedRevision !== revisions.get(id);
      const refused = conflict || reject?.action === "coven.automations.command.v1";
      if (refused) {
        const code = conflict ? "REVISION_CONFLICT" : "VALIDATION_FAILED";
        return { ok: false, status: 409, data: Buffer.from(JSON.stringify({ ok: false, accepted: false, action: request.body.action, status: "rejected", result: {
          schemaVersion: "coven.automations.v1", command, adoptionKey, outcome: "rejected", error: { code, message: "refused", httpStatus: 409, retryable: false, currentRevision: revisions.get(id) },
        } })) };
      }
      const nextRevision = command === "definition.create.v1" ? 1 : expectedRevision + 1;
      let doc = payload.definition;
      if (command === "definition.pause.v1") {
        doc = { ...documents.get(id), lifecycleState: "paused", revision: nextRevision };
        doc.integrity = computeDefinitionDigest(doc).digest;
      }
      documents.set(id, doc);
      revisions.set(id, nextRevision);
      store.set(id, { schemaVersion: 1, id, name: doc.display.name, status: doc.lifecycleState === "active" ? "ACTIVE" : "PAUSED",
        rrule: doc.trigger.schedule.rrule, timezone: doc.trigger.schedule.timezone, misfire: "latest", overlap: "forbid",
        timeoutMinutes: doc.policies.timeout.perRunMinutes, runtime: doc.runtimeRequirements.runtimeId, familiarId: doc.binding.familiarId,
        cwd: doc.action.cwd, prompt: doc.action.prompt, model: doc.runtimeRequirements.model, tags: doc.display.tags ?? [], retry: doc.policies.retry });
      return { ok: true, status: 200, data: Buffer.from(JSON.stringify({ ok: true, accepted: true, action: request.body.action, status: "completed", result: {
        schemaVersion: "coven.automations.v1", command, adoptionKey, outcome: "committed", revision: nextRevision, result: {},
      } })) };
    }
    const response = await transport(request);
    const action = request.body.action;
    if (!response.data?.accepted) return { ok: false, status: 400, data: Buffer.from(JSON.stringify({ ok: false, accepted: false, action, status: "rejected", reason: "refused" })) };
    const payload = response.data.event.payload;
    if (action === "coven.automations.definition.get.v1" && documents.has(request.body.id)) payload.definition = documents.get(request.body.id);
    if (payload.runs) payload.runs = payload.runs.map(({ automationRevision: _revision, ...run }) => ({ occurrenceId: "occ-" + run.id, sessionId: null, familiarId: null, runtime: null,
      exitCode: null, logJson: null, outputCommit: null, finishedAt: null, receiptId: null, attempts: [], ...run }));
    return { ok: true, status: 200, data: Buffer.from(JSON.stringify({ ok: true, accepted: true, action, status: "completed", event: { kind: "automations.changed", action, payload } })) };
  };
  return { transport, readTransport, calls, store, readSessionLog: async () => [] };
}

const astraId = journalRoutineId("astra");
let adoptionCounter = 0;
const mutation = () => ({ adoptionKey: `journal-test:${++adoptionCounter}`, source: null, timezone: "UTC" });
const parsePut = body => service.parseJournalAutomationPut(body && { mutation: mutation(), ...body });
async function saveReviewed(input, deps) {
  const observed = await service.readJournalAutomation(input.familiar, deps);
  const source = observed.body.routine?.reviewedSource ?? null;
  return service.saveJournalAutomation({ ...input, mutation: { ...mutation(), source, ...(source ? { expectedRevision: source.revision } : {}) } }, deps);
}

test("journal editing refuses a stale reviewed source without replacing a newer schedule", async () => {
  const daemon = fakeDaemon({ routines: [{ id: astraId, status: "PAUSED", tags: ["personal"], model: "chosen-model" }] });
  const observed = await service.readJournalAutomation("astra", daemon);
  const source = observed.body.routine.reviewedSource;
  const input = { familiar: "astra", enabled: true, hour: 9, minute: 0, familiarName: "Astra",
    mutation: { ...mutation(), source, expectedRevision: source.revision } };
  const first = await service.saveJournalAutomation(input, daemon);
  assert.equal(first.status, 200);
  const stale = await service.saveJournalAutomation({ ...input, hour: 16,
    mutation: { ...input.mutation, adoptionKey: mutation().adoptionKey } }, daemon);
  assert.equal(stale.status, 409);
  assert.equal(stale.body.conflict, true);
  assert.equal(daemon.store.get(astraId).rrule, "FREQ=DAILY;BYHOUR=9");
  assert.equal(daemon.store.get(astraId).model, "chosen-model");
  assert.deepEqual(daemon.store.get(astraId).tags, ["personal", "journal"]);
});

test("a lost journal command response remains uncertain and does not trigger another mutation", async () => {
  const daemon = fakeDaemon();
  let commands = 0;
  const readTransport = async request => {
    if (request.body?.action === "coven.automations.command.v1") {
      commands += 1;
      await daemon.readTransport(request);
      return { ok: false, status: 0, data: null };
    }
    return daemon.readTransport(request);
  };
  const result = await service.saveJournalAutomation({ familiar: "astra", enabled: true, hour: 9, minute: 0,
    familiarName: "Astra", mutation: mutation() }, { ...daemon, readTransport });
  assert.equal(result.status, 503);
  assert.equal(result.body.uncertain, true);
  assert.equal(commands, 1);
  assert.equal(daemon.store.has(astraId), true, "the fixture committed before dropping the reply");
  assert.equal(daemon.calls.some(call => call.envelope?.command === "definition.activate.v1"), false);
});

test("saving installs journal-context.sh and runs it as the prompt's one command", async () => {
  const { stat: statFile } = await import("node:fs/promises");
  const daemon = fakeDaemon();
  const result = await service.saveJournalAutomation({ familiar: "astra", enabled: true, hour: 9, minute: 0,
    familiarName: "Astra", mutation: mutation() }, daemon);
  assert.equal(result.status, 200);
  const script = path.join(root, "cave", "routine-scripts", "journal-context.sh");
  assert.equal((await statFile(script)).mode & 0o777, 0o755, "installed executable under the Cave home");
  const prompt = daemon.store.get(astraId).prompt;
  const blocks = [...prompt.matchAll(/```sh\n([\s\S]*?)\n```/g)].map((m) => m[1]);
  assert.equal(blocks.length, 1);
  assert.ok(blocks[0].startsWith(`${script} astra `), "the prompt's one command is the installed script");
  assert.match(prompt, /journal-reflection instructions v4\)$/);
});

test("GET reports no routine yet as available + null", async () => {
  const daemon = fakeDaemon();
  const result = await service.readJournalAutomation("astra", { ...daemon });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { ok: true, available: true, routine: null, lastRun: null, lastRunEntry: null, lastRunFailure: null });
});

test("GET returns the routine with its parsed time and the newest run", async () => {
  const daemon = fakeDaemon({
    routines: [{ id: astraId, name: "x", status: "ACTIVE", rrule: "FREQ=DAILY;BYHOUR=21", tags: ["journal"] }],
    runs: {
      [astraId]: [
        { id: "r1", automationId: astraId, runtime: "coven-code", status: "succeeded", startedAt: "2026-09-29T21:30:00Z" },
        { id: "r2", automationId: astraId, runtime: "coven-code", status: "failed", startedAt: "2026-09-30T21:30:00Z" },
      ],
    },
  });
  const result = await service.readJournalAutomation("astra", { ...daemon });
  assert.equal(result.body.routine.hour, 21);
  assert.equal(result.body.routine.minute, 0);
  assert.equal(result.body.routine.status, "ACTIVE");
  assert.equal(result.body.lastRun.id, "r2", "the newest run by startedAt, whatever the ledger order");
});

test("GET with an invalid familiar never reaches the daemon", async () => {
  const daemon = fakeDaemon();
  for (const bad of [null, "", "../astra", "a/b"]) {
    const result = await service.readJournalAutomation(bad, { ...daemon });
    assert.equal(result.status, 400);
  }
  assert.equal(daemon.calls.length, 0);
});

test("an offline daemon is reported as unavailable (503), never papered over", async () => {
  const daemon = fakeDaemon({ offline: true });
  const read = await service.readJournalAutomation("astra", { ...daemon });
  assert.equal(read.status, 503);
  assert.equal(read.body.ok, false);
  assert.equal(read.body.available, false);
  assert.match(read.body.error, /unavailable/);
  const put = await saveReviewed(
    { familiar: "astra", enabled: true, hour: 21, minute: 0, familiarName: "Astra" },
    { ...daemon },
  );
  assert.equal(put.status, 503);
  assert.equal(put.body.available, false);
  const run = await service.runJournalAutomation("astra", { ...daemon });
  assert.equal(run.status, 503);
});

test("a daemon too old for coven.automations.* is unavailable, not a validation error", async () => {
  const daemon = fakeDaemon({ reject: { action: "coven.automations.definition.get.v1", reason: "unknown action" } });
  const read = await service.readJournalAutomation("astra", { ...daemon });
  assert.equal(read.status, 503);
  assert.equal(read.body.available, false);
});

test("PUT enable creates a PAUSED coven-code routine in the familiar's journal dir", async () => {
  const daemon = fakeDaemon();
  const result = await saveReviewed(
    { familiar: "astra", enabled: true, hour: 21, minute: 0, familiarName: "Astra" },
    { ...daemon, workspaceDir: async () => "/ws/astra" },
  );
  assert.equal(result.status, 200);
  const created = daemon.store.get(astraId);
  const journalDir = path.join(root, "journal", "familiars", "astra");
  assert.equal(created.id, astraId);
  assert.equal(created.status, "PAUSED");
  assert.equal(daemon.calls.some(call => call.envelope?.command === "definition.activate.v1"), false);
  assert.equal(created.rrule, "FREQ=DAILY;BYHOUR=21");
  assert.equal(created.runtime, "coven-code");
  assert.equal(created.timeoutMinutes, 10);
  assert.deepEqual(created.tags, ["journal"]);
  assert.equal(created.familiarId, "astra");
  assert.equal(created.cwd, journalDir, "the routine's cwd is the familiar's journal dir");
  assert.equal(created.timezone, "UTC");
  assert.ok((await stat(journalDir)).isDirectory(), "the cwd exists before the routine is created");
  assert.ok(created.prompt.includes(`${journalDir}/<day>.md`), "the prompt names the entry files it writes");
  assert.match(created.prompt, /journal-context\.sh astra \S+ \S+ \S+\/cave\/board\.json\n/, "the prompt reads the Cave board by default");
  assert.ok(created.prompt.includes("/ws/astra"), "the prompt names the familiar's workspace");
  assert.equal(result.body.routine.hour, 21);
});

test("PUT disable pauses an existing routine and keeps its model + tags", async () => {
  const daemon = fakeDaemon({
    routines: [{ id: astraId, status: "ACTIVE", rrule: "FREQ=DAILY;BYHOUR=21", tags: ["mine"], model: "m-1" }],
  });
  const result = await saveReviewed(
    { familiar: "astra", enabled: false, hour: 7, minute: 0, familiarName: null },
    { ...daemon },
  );
  assert.equal(result.status, 200);
  const updated = daemon.store.get(astraId);
  assert.equal(updated.status, "PAUSED");
  assert.equal(updated.rrule, "FREQ=DAILY;BYHOUR=7", "the time changes with the same save");
  assert.equal(updated.model, "m-1");
  assert.deepEqual(updated.tags, ["mine", "journal"]);
  assert.equal(daemon.calls.some((c) => c.action === "coven.automations.create"), false);
});

test("PUT keeps a routine's runtime unless a new one is chosen", async () => {
  const daemon = fakeDaemon({
    routines: [{ id: astraId, status: "ACTIVE", rrule: "FREQ=DAILY;BYHOUR=21", tags: [], runtime: "copilot" }],
  });
  await saveReviewed(
    { familiar: "astra", enabled: true, hour: 21, minute: 0, familiarName: null, runtime: null },
    { ...daemon },
  );
  assert.equal(daemon.store.get(astraId).runtime, "copilot", "a save without a choice keeps the current harness");
  await saveReviewed(
    { familiar: "astra", enabled: true, hour: 21, minute: 0, familiarName: null, runtime: "codex" },
    { ...daemon },
  );
  assert.equal(daemon.store.get(astraId).runtime, "codex", "an explicit choice switches it");
  assert.equal(typeof parsePut({ familiar: "astra", enabled: true, hour: 1, runtime: "bash" }), "string", "only known harnesses");
  assert.equal(parsePut({ familiar: "astra", enabled: true, hour: 1, runtime: "claude" }).runtime, "claude");
});

test("a succeeded run that wrote nothing is reported as not written", async () => {
  // A signed-out harness prints "Login expired" and still exits 0, so the
  // daemon says succeeded. The entry check is what tells the pane otherwise.
  const startedAt = "2026-10-01T20:22:03.000Z";
  const routines = [{ id: astraId, status: "ACTIVE", rrule: "FREQ=DAILY;BYHOUR=21", tags: [] }];
  const runs = { [astraId]: [{ id: "r1", automationId: astraId, runtime: "coven-code", status: "succeeded", startedAt, sessionId: "s-1" }] };
  const day = (() => {
    const d = new Date(startedAt);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();

  const missing = await service.readJournalAutomation("astra", {
    ...fakeDaemon({ routines, runs }),
    readEntry: async () => ({ exists: false, source: null, modified: null }),
  });
  assert.deepEqual(missing.body.lastRunEntry, { date: day, written: false });

  const stale = await service.readJournalAutomation("astra", {
    ...fakeDaemon({ routines, runs }),
    readEntry: async () => ({ exists: true, source: "familiar", modified: "2026-10-01T08:00:00.000Z" }),
  });
  assert.equal(stale.body.lastRunEntry.written, false, "an entry older than the run is not this run's");

  const legacy = await service.readJournalAutomation("astra", {
    ...fakeDaemon({ routines, runs }),
    readEntry: async () => ({ exists: true, source: "legacy", modified: "2026-10-01T20:23:00.000Z" }),
  });
  assert.equal(legacy.body.lastRunEntry.written, false, "the routine only ever writes the familiar's own file");

  const written = await service.readJournalAutomation("astra", {
    ...fakeDaemon({ routines, runs }),
    readEntry: async (date, familiar) => {
      assert.equal(date, day, "the run's local day is checked");
      assert.equal(familiar, "astra");
      return { exists: true, source: "familiar", modified: "2026-10-01T20:23:00.000Z" };
    },
  });
  assert.deepEqual(written.body.lastRunEntry, { date: day, written: true });

  const running = await service.readJournalAutomation("astra", {
    ...fakeDaemon({ routines, runs: { [astraId]: [{ ...runs[astraId][0], status: "running" }] } }),
    readEntry: async () => assert.fail("a running run is not checked"),
  });
  assert.equal(running.body.lastRunEntry, null);
});

test("current routines are checked for the day before the run, and a skipped day counts", async () => {
  // v3+ routines reflect on yesterday and leave an existing entry alone, so
  // the entry for the previous local day is what the run is answerable for.
  const { buildJournalRoutinePrompt } = await import("../journal-automation.ts");
  const prompt = buildJournalRoutinePrompt({ familiarId: "astra", journalDir: "/j/astra" });
  const startedAt = "2026-10-07T13:00:00.000Z";
  const routines = [{ id: astraId, status: "ACTIVE", rrule: "FREQ=DAILY;BYHOUR=8", tags: [], prompt }];
  const runs = { [astraId]: [{ id: "r1", automationId: astraId, runtime: "coven-code", status: "succeeded", startedAt, sessionId: "s-1" }] };
  const previousDay = (() => {
    const d = new Date(startedAt);
    d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();

  const written = await service.readJournalAutomation("astra", {
    ...fakeDaemon({ routines, runs }),
    readEntry: async (date) => {
      assert.equal(date, previousDay, "the reflected day, not the run's own day");
      return { exists: true, source: "familiar", modified: "2026-10-06T23:00:00.000Z" };
    },
  });
  assert.deepEqual(written.body.lastRunEntry, { date: previousDay, written: true }, "an entry the run left as written still counts");

  const missing = await service.readJournalAutomation("astra", {
    ...fakeDaemon({ routines, runs }),
    readEntry: async () => ({ exists: false, source: null, modified: null }),
  });
  assert.deepEqual(missing.body.lastRunEntry, { date: previousDay, written: false });

  const legacy = await service.readJournalAutomation("astra", {
    ...fakeDaemon({ routines, runs }),
    readEntry: async () => ({ exists: true, source: "legacy", modified: "2026-10-07T13:01:00.000Z" }),
  });
  assert.equal(legacy.body.lastRunEntry.written, false, "a legacy file is never the routine's");
});

test("PUT with boardPath null leaves the board step out of the prompt", async () => {
  const daemon = fakeDaemon();
  await saveReviewed(
    { familiar: "astra", enabled: true, hour: 8, minute: 0, familiarName: "Astra" },
    { ...daemon, boardPath: null },
  );
  const created = daemon.store.get(astraId);
  assert.match(created.prompt, /journal-context\.sh astra \S+ \S+ -\n/, "the board argument is -");
});

test("PUT with hour null keeps a schedule set elsewhere", async () => {
  const daemon = fakeDaemon({
    routines: [{ id: astraId, status: "ACTIVE", rrule: "FREQ=WEEKLY;BYHOUR=9;BYDAY=MO", tags: [], runtime: "copilot" }],
  });
  const result = await saveReviewed(
    { familiar: "astra", enabled: false, hour: null, minute: 0, familiarName: null, runtime: null },
    { ...daemon },
  );
  assert.equal(result.status, 200);
  const updated = daemon.store.get(astraId);
  assert.equal(updated.rrule, "FREQ=WEEKLY;BYHOUR=9;BYDAY=MO", "the custom rule is untouched");
  assert.equal(updated.runtime, "copilot", "and so is the harness");
  assert.equal(updated.status, "PAUSED");
  assert.equal(result.body.routine.hour, null, "the pane is told it is not a single daily hour");

  const fresh = await saveReviewed(
    { familiar: "nova", enabled: true, hour: null, minute: 0, familiarName: null, runtime: null },
    { ...fakeDaemon() },
  );
  assert.equal(fresh.status, 400, "a new routine needs an hour");
  assert.equal(parsePut({ familiar: "astra", enabled: true, hour: null }).hour, null);
  assert.equal(typeof parsePut({ familiar: "astra", enabled: true }), "string", "a missing hour is still refused");
});

test("PUT disable with no routine is a no-op", async () => {
  const daemon = fakeDaemon();
  const result = await saveReviewed(
    { familiar: "nova", enabled: false, hour: 21, minute: 0, familiarName: null },
    { ...daemon },
  );
  assert.deepEqual(result.body, { ok: true, available: true, routine: null, lastRun: null });
  assert.deepEqual(daemon.calls.map((c) => c.action), ["coven.automations.definition.get.v1"]);
});

test("PUT surfaces a daemon refusal as 422 with the reason", async () => {
  const daemon = fakeDaemon({ reject: { action: "coven.automations.command.v1", reason: "cwd outside task boundary" } });
  const result = await saveReviewed(
    { familiar: "astra", enabled: true, hour: 21, minute: 0, familiarName: null },
    { ...daemon },
  );
  assert.equal(result.status, 422);
  assert.equal(result.body.available, true);
  assert.match(result.body.error, /VALIDATION_FAILED/);
});

test("parseJournalAutomationPut validates every field", () => {
  const good = { mutation: mutation(), familiar: "astra", enabled: true, hour: 21, minute: 0, familiarName: "  Astra\nthe Bright " };
  assert.deepEqual(parsePut(good), {
    mutation: good.mutation,
    familiar: "astra",
    enabled: true,
    hour: 21,
    minute: 0,
    familiarName: "Astra the Bright",
    runtime: null,
  });
  assert.equal(typeof parsePut(null), "string");
  assert.equal(typeof parsePut({ ...good, familiar: "../x" }), "string");
  assert.equal(typeof parsePut({ ...good, enabled: "yes" }), "string");
  assert.equal(typeof parsePut({ ...good, hour: 24 }), "string");
  assert.equal(typeof parsePut({ ...good, minute: "30" }), "string");
  assert.equal(typeof parsePut({ ...good, minute: 30 }), "string", "the native scheduler cannot run at :30");
  const { minute: _omit, ...noMinute } = good;
  assert.equal(parsePut(noMinute).minute, 0, "minute is optional and means :00");
});

test("POST run needs an existing routine, then runs it", async () => {
  const empty = fakeDaemon();
  const missing = await service.runJournalAutomation("astra", { ...empty });
  assert.equal(missing.status, 404);
  assert.equal(empty.calls.some((c) => c.action === "coven.automations.run"), false);

  const daemon = fakeDaemon({ routines: [{ id: astraId, status: "PAUSED", rrule: "FREQ=DAILY;BYHOUR=21", tags: [] }] });
  const ran = await service.runJournalAutomation("astra", { ...daemon });
  assert.equal(ran.status, 200);
  assert.deepEqual(ran.body.run, { runId: "run-1", status: "running", sessionId: "s-1" });
  assert.deepEqual(daemon.calls.at(-1), { action: "coven.automations.run", id: astraId });
});

test("POST run reports a failed run with the daemon's error", async () => {
  const daemon = fakeDaemon({
    routines: [{ id: astraId, status: "ACTIVE", rrule: "FREQ=DAILY;BYHOUR=21", tags: [] }],
    runOutcome: { runId: "run-2", status: "failed", error: "runtime coven-code not installed" },
  });
  const result = await service.runJournalAutomation("astra", { ...daemon });
  assert.equal(result.status, 502);
  assert.equal(result.body.ok, false);
  assert.match(result.body.error, /not installed/);
});

test("GET explains a failed last run from its session log", async () => {
  const daemon = fakeDaemon({
    routines: [{ id: astraId, name: "x", status: "ACTIVE", rrule: "FREQ=DAILY;BYHOUR=21", tags: ["journal"] }],
    runs: {
      [astraId]: [
        { id: "r9", automationId: astraId, runtime: "claude", status: "failed", sessionId: "session-q", startedAt: "2026-10-06T02:00:29Z" },
      ],
    },
  });
  const asked = [];
  const result = await service.readJournalAutomation("astra", {
    ...daemon,
    readSessionLog: async (id) => {
      asked.push(id);
      return [{ message: "You've hit your weekly limit · resets 1am (America/Chicago)\n" }, { message: 'exit: {"exitCode":1}' }];
    },
  });
  assert.deepEqual(asked, ["session-q"]);
  assert.equal(result.body.lastRunFailure.kind, "quota");
  assert.match(result.body.lastRunFailure.message, /weekly limit/);
});

test("GET leaves lastRunFailure null for a succeeded run or an unreadable log", async () => {
  const routines = [{ id: astraId, name: "x", status: "ACTIVE", rrule: "FREQ=DAILY;BYHOUR=21", tags: ["journal"] }];
  const ok = fakeDaemon({ routines, runs: { [astraId]: [{ id: "r1", automationId: astraId, runtime: "claude", status: "succeeded", sessionId: "s", startedAt: "2026-10-06T02:00:29Z" }] } });
  let reads = 0;
  const okResult = await service.readJournalAutomation("astra", {
    ...ok,
    readSessionLog: async () => { reads += 1; return []; },
    readEntry: async () => ({ exists: true, source: "file", modified: "2026-10-06T02:01:00Z" }),
  });
  assert.equal(okResult.body.lastRunFailure, null);
  assert.equal(reads, 0, "a succeeded run's log is never read");
  const failed = fakeDaemon({ routines, runs: { [astraId]: [{ id: "r2", automationId: astraId, runtime: "claude", status: "failed", sessionId: "s", startedAt: "2026-10-06T02:00:29Z" }] } });
  const failedResult = await service.readJournalAutomation("astra", {
    ...failed,
    readSessionLog: async () => { throw new Error("daemon down"); },
  });
  assert.equal(failedResult.status, 200, "a log read failure never hides the routine");
  assert.equal(failedResult.body.lastRunFailure, null);
});

test("GET flags a routine saved with older reflection instructions", async () => {
  const { JOURNAL_ROUTINE_PROMPT_MARKER } = await import("../journal-automation.ts");
  const base = { id: astraId, name: "x", status: "ACTIVE", rrule: "FREQ=DAILY;BYHOUR=21", tags: ["journal"] };
  const stale = await service.readJournalAutomation("astra", { ...fakeDaemon({ routines: [{ ...base, prompt: "You are Astra, writing today's entry." }] }) });
  assert.equal(stale.body.promptOutdated, true);
  const fresh = await service.readJournalAutomation("astra", { ...fakeDaemon({ routines: [{ ...base, prompt: `...\n${JOURNAL_ROUTINE_PROMPT_MARKER}` }] }) });
  assert.equal(fresh.body.promptOutdated, false);
  const none = await service.readJournalAutomation("astra", { ...fakeDaemon() });
  assert.equal(none.body.promptOutdated, undefined, "no routine, nothing to update");
});

test("a saved routine's prompt carries the current instructions marker", async () => {
  const { JOURNAL_ROUTINE_PROMPT_MARKER } = await import("../journal-automation.ts");
  const daemon = fakeDaemon();
  const result = await saveReviewed(
    { familiar: "astra", enabled: true, hour: 4, minute: 0, familiarName: "Astra" },
    { ...daemon },
  );
  assert.ok(result.body.routine.prompt.includes(JOURNAL_ROUTINE_PROMPT_MARKER));
  assert.equal(result.body.promptOutdated, false);
});


test("journal lookup is one typed get at the stable ID and exposes its reviewed revision", async () => {
  const daemon = fakeDaemon({ routines: [{ id: astraId, status: "PAUSED" }] });
  const result = await service.readJournalAutomation("astra", daemon);
  assert.equal(result.status, 200);
  assert.equal(daemon.calls[0].action, "coven.automations.definition.get.v1");
  assert.equal(daemon.calls[0].id, astraId);
  assert.equal(result.body.routine.revision, 1);
  assert.equal(result.body.routine.reviewedSource.routine.id, astraId);
});

test("a history failure preserves the journal definition while identifying unavailable run evidence", async () => {
  const daemon = fakeDaemon({ routines: [{ id: astraId }], reject: { action: "coven.automations.runs", reason: "unreadable" } });
  const result = await service.readJournalAutomation("astra", daemon);
  assert.equal(result.status, 200);
  assert.equal(result.body.routine.id, astraId);
  assert.equal(result.body.lastRun, null);
  assert.equal(result.body.lastRunUnavailable, true);
});


test("journal writes without a caller revision and adoption contract are refused before any daemon call", async () => {
  const daemon = fakeDaemon();
  const result = await service.saveJournalAutomation({ familiar: "astra", enabled: true, hour: 8, minute: 0, familiarName: null, runtime: null }, daemon);
  assert.equal(result.status, 400);
  assert.equal(daemon.calls.length, 0);
});

test("journal retry keeps its prepared prompt when the familiar workspace changes", async () => {
  const daemon = fakeDaemon();
  let workspace = "/workspace/original";
  const commands = [];
  const deps = { ...daemon, workspaceDir: async () => workspace, readTransport: async request => {
    if (request.body?.action === "coven.automations.command.v1") {
      commands.push(request.body);
      return { ok: false, status: 0, data: null };
    }
    return daemon.readTransport(request);
  } };
  const input = { familiar: "astra", enabled: true, hour: 9, minute: 0, familiarName: "Astra", mutation: mutation() };
  const first = await service.saveJournalAutomation(input, deps);
  assert.equal(first.body.uncertain, true);
  workspace = "/workspace/changed";
  await service.saveJournalAutomation(input, deps);
  assert.equal(commands.length, 2);
  assert.deepEqual(commands[1], commands[0], "the exact command, including derived prompt, must survive retry");
});

test("a completed reflection needs yesterday's entry, including a day already written", async () => {
  const { buildJournalRoutinePrompt } = await import("../journal-automation.ts");
  const prompt = buildJournalRoutinePrompt({ familiarId: "astra", journalDir: "/j/astra" });
  const routines = [{ id: astraId, status: "ACTIVE", rrule: "FREQ=DAILY;BYHOUR=8", tags: [], prompt }];
  const run = { id: "r1", automationId: astraId, runtime: "coven-code", status: "succeeded", startedAt: "2026-10-07T13:00:00Z", sessionId: "s-1" };
  const requests = [];
  const reason = "failed: context script needs approval; nothing written";
  const read = (readEntry) => service.readJournalAutomation("astra", {
    ...fakeDaemon({ routines, runs: { [astraId]: [run] } }),
    readEntry,
    readSessionLog: async (id) => {
      requests.push(id);
      return [{ message: "Earlier network error" }, { message: reason }, { message: 'exit: {"exitCode":0}' }];
    },
  });
  const skipped = await read(async () => ({ exists: true, source: "familiar", modified: "2026-10-06T12:00:00Z" }));
  assert.equal(skipped.body.lastRun.status, "succeeded");
  assert.equal(skipped.body.lastRunFailure, null);
  const unknown = await read(async () => { throw new Error("storage unavailable"); });
  assert.equal(unknown.body.lastRunEntry, null);
  assert.equal(unknown.body.lastRun.status, "succeeded");
  assert.deepEqual(requests, []);
  const missing = await read(async () => ({ exists: false, source: null, modified: null }));
  assert.equal(missing.body.lastRun.status, "failed");
  assert.equal(missing.body.lastRunFailure.message, reason);
  assert.deepEqual(requests, ["s-1"]);
  const unrelated = await service.readJournalAutomation("astra", {
    ...fakeDaemon({ routines, runs: { [astraId]: [run] } }),
    readEntry: async () => ({ exists: false }),
    readSessionLog: async () => [{ message: "ordinary tool output" }],
  });
  assert.equal(unrelated.body.lastRun.status, "failed");
  assert.equal(unrelated.body.lastRunFailure, null);
  assert.equal(run.status, "succeeded", "preserve the daemon's original record");
});

test("only a final, safe reflection failure can explain a missing entry", async () => {
  const routines = [{ id: astraId, status: "ACTIVE", rrule: "FREQ=DAILY;BYHOUR=8", tags: [] }];
  const reason = "failed: the journal-context.sh command needed approval and did not run; nothing written";
  for (const runtime of ["claude", "codex", "coven-code"]) {
    const read = (log, status = "succeeded") => service.readJournalAutomation("astra", {
      ...fakeDaemon({ routines, runs: { [astraId]: [{ id: "r2", automationId: astraId, sessionId: "s2", runtime, status, startedAt: "2026-11-01T06:59:59Z" }] } }),
      readEntry: async (_date, familiar) => {
        assert.equal(familiar, "astra");
        return { exists: false };
      },
      readSessionLog: async () => { if (!log) throw new Error("unavailable"); return log; },
    });
    for (const log of [null, [], [null, {}], [{ message: reason }, { message: "wrote another entry" }],
      [{ message: "failed: token=secret; nothing written" }], [{ message: "failed: /Users/private/key; nothing written" }],
      [{ message: "failed: first\nsecond; nothing written" }], [{ message: "tool failed" }]]) {
      const view = await read(log);
      assert.equal(view.status, 200);
      assert.equal(view.body.lastRun.status, "failed");
      assert.equal(view.body.lastRunFailure, null);
    }
    assert.equal((await read([{ message: reason + "\n" }])).body.lastRunFailure.message, reason);
    for (const messages of [
      [JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: reason } }), JSON.stringify({ type: "turn.completed" })],
      [JSON.stringify({ type: "result", subtype: "success", result: reason })],
      [[JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: reason } }), JSON.stringify({ type: "turn.completed" }), 'exit: {"exitCode":0}'].join("\r\n")],
      ["progress\r\n\u001b[31m" + reason + "\u001b[0m\r\n"],
    ]) {
      const view = await read(messages.map(message => ({ message })));
      assert.equal(view.body.lastRunFailure?.message, reason);
    }
    const info = message => ({ level: "info", message });
    const event = JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: reason } });
    const ending = info('exit: {"exitCode":0}');
    for (const text of [reason, "\u001b[31m" + reason + "\u001b[0m\r\n", event, event + '\r\n{"type":"turn.completed"}\r\n']) {
      for (let split = 1; split < text.length; split++) {
        const fragments = [info(text.slice(0, split)), info(text.slice(split)), ending];
        assert.equal((await read(fragments)).body.lastRunFailure?.message, reason, "split at " + split);
      }
    }
    for (const log of [
      [{ level: "tool", message: reason }, ending],
      [{ level: "error", message: reason }, ending],
      [info("failed: approval "), { level: "tool", message: "denied; nothing written" }, ending],
      [info(reason), info("truncated..."), ending],
      [info(reason), info("new reply"), ending],
    ]) {
      assert.equal((await read(log)).body.lastRunFailure, null);
    }
    for (const terminal of [
      "exit: {malformed",
      'exit: {"exitCode":0}\nnewer text',
      JSON.stringify({ type: "item.completed", item: { type: "command_execution", text: reason } }),
      JSON.stringify({ type: "result", subtype: "success", result: "other reply" }),
      JSON.stringify({ type: "result", result: reason, subtype: "error" }),
      JSON.stringify({ type: "item.completed", item: null }),
    ]) {
      assert.equal((await read([{ message: reason }, { message: terminal }])).body.lastRunFailure, null);
    }
    for (const status of ["running", "cancelled"]) {
      const view = await read([{ message: reason }], status);
      assert.equal(view.body.lastRun.status, status);
      assert.equal(view.body.lastRunEntry, null);
      assert.equal(view.body.lastRunFailure, null);
    }
  }
});

test("v3 and v4 reflect yesterday across local midnight and preserve a human entry", async () => {
  for (const version of [3, 4]) {
    const routines = [{ id: astraId, status: "ACTIVE", rrule: "FREQ=DAILY;BYHOUR=8", tags: [], prompt: "(journal-reflection instructions v" + version + ")" }];
    for (const [startedAt, yesterday] of [["2026-03-09T00:15:00", "2026-03-08"], ["2026-11-02T00:15:00", "2026-11-01"], ["2027-01-01T00:01:00", "2026-12-31"]]) {
      const entry = { exists: true, source: "familiar", modified: "2026-01-01T00:00:00Z" };
      const view = await service.readJournalAutomation("astra", {
        ...fakeDaemon({ routines, runs: { [astraId]: [{ id: "r1", automationId: astraId, runtime: "claude", status: "succeeded", startedAt, sessionId: "s1" }] } }),
        readEntry: async () => Object.freeze(entry),
      });
      assert.deepEqual(view.body.lastRunEntry, { date: yesterday, written: true });
      assert.equal(view.body.lastRun.status, "succeeded");
    }
  }
});

test("late visibility and duplicate history are re-evaluated without changing the ledger", async () => {
  const routine = { id: astraId, prompt: "(journal-reflection instructions v3)" };
  const run = { id: "latest", automationId: astraId, status: "succeeded", startedAt: "2026-12-31T02:00:00Z", exitCode: 0 };
  const earlier = { ...run, id: "prior", startedAt: "2026-12-31T01:00:00Z", status: "failed" };
  let visible = false;
  // The SDK rejects repeated IDs. Never infer a successful entry from
  // an ambiguous ledger, even when both records say succeeded.
  const duplicate = await service.readJournalAutomation("astra", {
    ...fakeDaemon({ routines: [routine], runs: { [astraId]: [run, run] } }),
  });
  assert.equal(duplicate.body.lastRunUnavailable, true);
  assert.equal(duplicate.body.lastRun, null);
  const daemon = fakeDaemon({ routines: [routine], runs: { [astraId]: [earlier, run] } });
  const read = () => service.readJournalAutomation("astra", {
    ...daemon, readEntry: async () => ({ exists: visible, source: visible ? "familiar" : null, modified: null }),
  });
  const missing = JSON.parse(JSON.stringify((await read()).body));
  assert.equal(missing.lastRun.id, run.id);
  assert.equal(missing.lastRun.status, "failed");
  assert.equal(missing.lastRun.exitCode, 0);
  visible = true;
  assert.equal((await read()).body.lastRun.status, "succeeded");
  assert.equal(run.status, "succeeded");
});

test("an invalid run date or missing legacy modification time cannot prove a missing entry", async () => {
  for (const startedAt of ["invalid", "2026-12-31T02:00:00Z"]) {
    const run = { id: "r", automationId: astraId, status: "succeeded", startedAt };
    const { body } = await service.readJournalAutomation("astra", {
      ...fakeDaemon({ routines: [{ id: astraId }], runs: { [astraId]: [run] } }),
      readEntry: async () => ({ exists: true, source: "familiar", modified: null }),
    });
    assert.equal(body.lastRunEntry, null);
    if (startedAt === "invalid") assert.equal(body.lastRunUnavailable, true);
    else assert.equal(body.lastRun.status, "succeeded");
  }
});

test("real journal files preserve an earlier day while a delayed entry resolves a missing result", async () => {
  const store = await import("./journal-store.ts");
  assert.equal(store.familiarJournalDir("astra"), path.join(root, "journal", "familiars", "astra"));
  const routine = { id: astraId, prompt: "(journal-reflection instructions v3)" };
  const reason = "failed: approval denied; nothing written";
  const run = { id: "pending", automationId: astraId, status: "succeeded", startedAt: "2026-03-09T00:01:00", exitCode: 0,
    logJson: JSON.stringify({ type: "result", subtype: "success", result: reason }) };
  const daemon = fakeDaemon({ routines: [routine], runs: { [astraId]: [run] } });
  const entry = { reflectedBy: "astra", reflection: "Earlier day", generatedAt: null };
  await store.writeJournalEntry("2026-03-07", entry);
  const first = await service.readJournalAutomation("astra", daemon);
  assert.equal(first.body.lastRun.status, "failed");
  assert.equal(first.body.lastRunFailure?.message, reason);
  assert.equal(JSON.stringify(first.body).includes("logJson"), false);
  const saved = await store.writeJournalEntry("2026-03-08", { ...entry, reflection: "Human entry" });
  const second = await service.readJournalAutomation("astra", daemon);
  assert.equal(second.body.lastRun.status, "succeeded");
  assert.equal(second.body.lastRunFailure, null);
  assert.deepEqual(await store.readJournalEntry("2026-03-08", "astra"), saved);
  assert.equal((await store.readJournalEntry("2026-03-07", "astra")).entry.reflection, entry.reflection);
});

test("a newer execution does not hide a watched retry or expose another routine's run", async () => {
  const routine = { id: astraId, prompt: "(journal-reflection instructions v3)" };
  const retry = { id: "retry", automationId: astraId, startedAt: "2026-03-09T08:00:00Z", status: "succeeded",
    occurrenceId: "occ-retry", sessionId: null, familiarId: "astra", runtime: "codex", exitCode: 0, logJson: "private",
    automationRevision: 1, definitionDigest: null, authorityProfile: null, timeoutAt: null,
    outputCommit: null, finishedAt: "2026-03-09T08:01:00Z", receiptId: null, attempts: [] };
  const latest = { ...retry, id: "next", startedAt: "2026-03-10T08:00:00Z", finishedAt: null, status: "running" };
  const read = async (owner, exists) => service.readJournalAutomation("astra", {
    ...fakeDaemon({ routines: [routine], runs: { [astraId]: [latest], other: [{ ...retry, automationId: owner }] } }),
    readEntry: async () => ({ exists, source: exists ? "familiar" : null, modified: null }),
  }, "retry");
  for (const exists of [true, false]) {
    const { body } = await read(astraId, exists);
    assert.equal(body.lastRun.id, "next");
    assert.equal(body.lastRun.status, "running");
    assert.deepEqual(body.watchedRun, { id: "retry", status: exists ? "succeeded" : "failed", entry: { date: "2026-03-08", written: exists } });
    assert.equal(JSON.stringify(body).includes("private"), false);
  }
  assert.equal((await read("other", true)).body.watchedRun, null);
  const current = { ...routine, revision: 2 };
  for (const revision of [1, undefined, "2", 0]) {
    // The previous definition may have reflected on the run’s own date.
    // A file lookup using the current prompt could invent a failure or success.
    const daemon = fakeDaemon({ routines: [current], runs: { [astraId]: [
      { ...latest, status: "succeeded", automationRevision: revision },
      { ...retry, automationRevision: 1 },
    ] } });
    let reads = 0;
    const { body } = await service.readJournalAutomation("astra", {
      ...daemon, readEntry: async () => { reads++; return { exists: false }; },
    }, "retry");
    assert.equal(body.lastRun.status, "succeeded");
    assert.equal(body.lastRunEntry, null);
    assert.equal(body.lastRunFailure, null);
    assert.deepEqual(body.watchedRun, { id: "retry", status: "succeeded", entry: null });
    assert.equal(reads, 0);
  }
});

test("an unavailable run detail cannot turn a process exit into a journal outcome", async () => {
  const daemon = fakeDaemon({
    routines: [{ id: astraId, prompt: "(journal-reflection instructions v3)" }],
    runs: { [astraId]: [{ id: "old", automationId: astraId, status: "succeeded", startedAt: "2026-10-07T08:00:00Z" }] },
    reject: { action: "coven.automations.run.get.v1", reason: "unavailable" },
  });
  let lookup = false;
  const { body } = await service.readJournalAutomation("astra", {
    ...daemon, readEntry: async () => { lookup = true; return { exists: false }; },
  });
  assert.equal(body.lastRun.status, "succeeded");
  assert.equal(body.lastRunEntry, null);
  assert.equal(body.lastRunFailure, null);
  assert.equal(lookup, false);
  assert.equal(daemon.calls.filter(call => call.action === "coven.automations.run.get.v1").length, 1);
});
