// Adapter tests: the ten fixture states (spec §1) and the fail-closed rules
// R3/R4/R5/R6/R7 at the adapter boundary. The daemon adapter is exercised
// with an injected daemon call and temp coven homes — the real socket and a
// live daemon belong to the Phase 4 E2E lane (threads-986.17.6).
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";

import {
  DAEMON_PROPOSALS_PATH,
  DaemonThreadsAdapter,
  FixturesThreadsAdapter,
  httpStatusForEnvelope,
  activeThreadsAdapter,
} from "./threads-adapters.ts";
import { canonicalProposalRevision } from "./proposal-authority.ts";
import { normalizeProposal } from "./proposal-normalize.ts";
import type { ThreadsEnvelope } from "./threads-read.ts";

const WEAVE_HOLDS = "11111111-1111-4111-8111-111111111111";
const WEAVE_FRAYED = "22222222-2222-4222-8222-222222222222";
const WEAVE_SNAPPED = "33333333-3333-4333-8333-333333333333";
const WEAVE_UNKNOWN = "44444444-4444-4444-8444-444444444444";
const THREAD_HOLDS_SOUL = "aaaaaaa1-0001-4001-8001-000000000001";
const THREAD_FRAYED = "aaaaaaa2-0002-4002-8002-000000000001";
const FRAYED_STRAND = "bbbbbbb2-0002-4002-8002-000000000001";
const PROPOSAL_OK = "cccccccc-0001-4001-8001-000000000001";
const PROPOSAL_REVISION = "a".repeat(64);

const tempRoot = path.join(process.cwd(), "artifacts", "test-tmp", `threads-adapters-${process.pid}`);
let tempCounter = 0;
function tempDir(prefix: string): string {
  const dir = path.join(tempRoot, `${prefix}${++tempCounter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

const phase5FixtureRoot = path.join(process.cwd(), "fixtures", "phase-5");

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

function loadPhase5Pair(name: string): { staged: unknown; summary: unknown } {
  return {
    staged: readJson(path.join(phase5FixtureRoot, `${name}.staged-envelope.json`)),
    summary: readJson(path.join(phase5FixtureRoot, `${name}.daemon-summary.json`)),
  };
}

function assertHasNoDecisions(authority: { state: string; availableDecisions?: unknown }) {
  assert.equal("availableDecisions" in authority, false);
}

after(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

function assertMeta(envelope: ThreadsEnvelope<unknown>, adapter: "fixtures" | "daemon") {
  assert.equal(envelope.meta.adapter, adapter);
  assert.ok(Number.isFinite(Date.parse(envelope.meta.observedAt)), "observedAt must be a timestamp");
  assert.ok(Number.isFinite(Date.parse(envelope.meta.staleAfter)), "staleAfter must be a timestamp");
  assert.ok(envelope.meta.sourceCursor.length > 0, "sourceCursor must be present");
}

describe("fixtures adapter — weave states", () => {
  const adapter = new FixturesThreadsAdapter();

  it("weave-holds: rail row rolls up holds and is verified", async () => {
    const res = await adapter.listWeaves("sage");
    assertMeta(res, "fixtures");
    assert.equal(res.blocked, false);
    assert.equal(res.data?.length, 1);
    assert.equal(res.data?.[0]?.familiarId, "sage");
    assert.equal("kind" in res.data![0]!, false);
    const weave = res.data?.[0];
    assert.ok(weave && !("kind" in weave));
    assert.equal(weave.id, WEAVE_HOLDS);
    assert.deepEqual(weave.tensionRollup, { state: "holds" });
    assert.equal(weave.coherence, "coherent");
    assert.equal(res.meta.verified, true);
  });

  it("weave-frayed: rollup frays, coherence degraded with the named surface", async () => {
    const res = await adapter.weave(WEAVE_FRAYED);
    assert.equal(res.data?.tensionRollup.state, "frayed");
    assert.equal(res.data?.coherence, "degraded");
    assert.deepEqual(res.data?.degradedSurfaces, ["MEMORY.md"]);
  });

  it("weave-snapped: rollup snapped, coherence broken", async () => {
    const res = await adapter.weave(WEAVE_SNAPPED);
    assert.equal(res.data?.tensionRollup.state, "snapped");
    assert.equal(res.data?.coherence, "broken");
  });

  it("weave-unknown: unrecognized tension and coherence fail closed (R1)", async () => {
    const res = await adapter.weave(WEAVE_UNKNOWN);
    assert.equal(res.data?.tensionRollup.state, "unknown");
    assert.equal(res.data?.coherence, "unknown");
  });

  it("unknown weave id answers not-found blocked, never empty-healthy (R11)", async () => {
    const res = await adapter.weave("99999999-9999-4999-8999-999999999999");
    assert.equal(res.blocked, true);
    assert.equal(res.why, "not-found");
    assert.equal(httpStatusForEnvelope(res, "GET"), 404);
  });

  it("daemon-timeout scenario blocks every read (R3)", async () => {
    const timedOut = new FixturesThreadsAdapter({ scenario: "daemon-timeout" });
    for (const envelope of [
      await timedOut.listWeaves(),
      await timedOut.weave(WEAVE_HOLDS),
      await timedOut.thread(THREAD_FRAYED),
      await timedOut.strands(THREAD_FRAYED),
      await timedOut.audit(THREAD_FRAYED),
      await timedOut.proposals(),
    ]) {
      assert.equal(envelope.blocked, true);
      assert.equal(envelope.why, "daemon-timeout");
      assert.equal(envelope.meta.verified, false);
    }
  });

  it("missing fixtures block with no-fixture (R4) — nothing is fabricated", async () => {
    const empty = new FixturesThreadsAdapter({ root: tempDir("phase4-empty-") });
    const res = await empty.listWeaves();
    assert.equal(res.blocked, true);
    assert.equal(res.why, "no-fixture");
  });

  it("degraded fixture is served beside healthy weaves for daemon-absent R12 exercise", async () => {
    const res = await adapter.listWeaves("charm");
    assert.equal(res.blocked, false);
    assert.equal(res.data?.length, 1);
    const degraded = res.data?.[0];
    assert.ok(degraded && "kind" in degraded);
    assert.equal(degraded.familiarId, "charm");
    assert.equal(degraded.reason, "ward-config-unparseable");
  });
});

describe("fixtures adapter — thread and strands", () => {
  const adapter = new FixturesThreadsAdapter();

  it("thread view carries channels and per-channel required strands", async () => {
    const res = await adapter.thread(THREAD_HOLDS_SOUL);
    assert.equal(res.data?.surface, "SOUL.md");
    assert.deepEqual(res.data?.holdsUnder, ["mutation", "forced"]);
    assert.deepEqual(res.data?.requiredStrands.forced, ["ContentHash", "ManifestEntry"]);
  });

  it("frayed strand carries the current-vs-expected diff from observations", async () => {
    const res = await adapter.strands(THREAD_FRAYED);
    const blamed = res.data?.find((s) => s.id === FRAYED_STRAND);
    assert.ok(blamed, "blamed strand present");
    assert.deepEqual(blamed?.fray, {
      expected: "bebebebebebebebe",
      observed: "cacacacacacacaca",
      observedAt: "2026-07-15T09:00:00.000Z",
    });
  });
});

describe("fixtures adapter — audit lineage", () => {
  const adapter = new FixturesThreadsAdapter();

  it("audit-with-lineage: frayed thread walks verdict -> proposal rows, newest first", async () => {
    const res = await adapter.audit(THREAD_FRAYED);
    assert.equal(res.blocked, false);
    const ids = res.data?.map((r) => r.id);
    assert.deepEqual(ids, [4, 2, 1]);
    assert.equal(res.data?.[2]?.decision, "degrade_to_proposal");
    assert.equal(res.data?.[1]?.proposalId, PROPOSAL_OK);
    assert.equal(res.meta.sourceCursor, "ward_audit:4");
  });

  it("R7: an entry with an unresolvable proposal ref is still listed", async () => {
    const res = await adapter.audit(THREAD_FRAYED);
    const orphan = res.data?.find((r) => r.id === 4);
    assert.ok(orphan, "orphan-ref row present, never silently dropped");
    assert.equal(orphan?.proposalId, "ffffffff-9999-4999-8999-999999999999");
  });

  it("audit-empty: a thread with no rows is a verified empty list, not blocked", async () => {
    const res = await adapter.audit(THREAD_HOLDS_SOUL);
    assert.equal(res.blocked, false);
    assert.deepEqual(res.data, []);
    assert.equal(res.meta.verified, true);
  });

  it("one weave audit read carries every thread's own envelope (#6750)", async () => {
    const res = await adapter.weaveAudit(WEAVE_FRAYED);
    assert.equal(res.blocked, false);
    const lineage = res.data?.threads[THREAD_FRAYED];
    assert.ok(lineage, "the frayed thread has its own envelope");
    assert.equal(lineage?.blocked, false);
    assert.deepEqual(lineage?.data?.map((r) => r.id), [4, 2, 1], "same rows as the per-thread read");
    assert.equal(lineage?.meta.sourceCursor, "ward_audit:4");
    const weave = await adapter.weave(WEAVE_FRAYED);
    assert.deepEqual(
      Object.keys(res.data?.threads ?? {}).sort(),
      (weave.data?.threads ?? []).map((t) => t.id).sort(),
      "exactly the weave's threads, no more and no fewer",
    );
  });

  it("a weave that can't be read blocks its audit too, never an empty batch", async () => {
    const res = await adapter.weaveAudit("99999999-9999-4999-8999-999999999999");
    assert.equal(res.blocked, true);
    assert.equal(res.why, "not-found");
  });

  it("pagination honors before=<rowid>", async () => {
    const res = await adapter.audit(THREAD_FRAYED, 2);
    assert.deepEqual(
      res.data?.map((r) => r.id),
      [1],
    );
  });
});

describe("fixtures adapter — proposals", () => {
  const adapter = new FixturesThreadsAdapter();

  it("joins Phase 5 fixture summaries while retaining Phase 4 staged proposals (R6)", async () => {
    const res = await adapter.proposals();
    assert.equal(res.blocked, false);
    const okEntries = res.data?.filter((p) => p.parse === "ok") ?? [];
    const corrupt = res.data?.filter((p) => p.parse === "corrupt") ?? [];
    assert.equal(okEntries.length, 9);
    assert.equal(corrupt.length, 1);
    assert.equal(corrupt[0]?.payload, null);
    const utf8 = okEntries.find((p) => p.payload?.id === PROPOSAL_OK);
    assert.equal(utf8?.payload?.edits[0]?.contents.encoding, "utf8");
    assert.deepEqual(utf8?.authority, { state: "legacy", reviewKind: "authority" });

    const scheduled = okEntries.find((p) => p.payload?.id === "cccccccc-0000-4000-8000-000000000501");
    assert.ok(scheduled, "Phase 5 staged fixture is listed");
    assert.equal(scheduled.payload?.edits[0]?.contents.data, "Proposed change for awaiting-human-approval.\n");
    assert.equal(scheduled.authority?.state, "verified");
    if (scheduled.authority?.state !== "verified") return;
    assert.equal(scheduled.authority.lifecycle, "awaiting-human-approval");
    assert.equal(scheduled.authority.approvalPath.label, "human_required");
  });

  it("pending-empty: an empty pending dir is a verified empty list", async () => {
    const emptyPending = new FixturesThreadsAdapter({ pendingDir: tempDir("phase4-pending-empty-") });
    const res = await emptyPending.proposals();
    assert.equal(res.blocked, false);
    assert.deepEqual(res.data, []);
    assert.equal(res.meta.verified, true);
  });

  it("an unreadable pending listing fails closed, never throws", async () => {
    // A regular file where the dir should be: existsSync passes, readdir throws.
    const notADir = path.join(tempDir("phase4-pending-unreadable-"), "pending");
    writeFileSync(notADir, "not a directory");
    const broken = new FixturesThreadsAdapter({ pendingDir: notADir });
    const res = await broken.proposals();
    assert.equal(res.blocked, true);
    assert.equal(res.why, "no-fixture");
    assert.equal(res.meta.verified, false);
    assert.equal(res.data, null);
  });

  it("R5: approve and reject refuse in fixtures mode — no daemon, no decision", async () => {
    for (const envelope of [await adapter.approve(PROPOSAL_OK), await adapter.reject(PROPOSAL_OK)]) {
      assert.equal(envelope.blocked, true);
      assert.equal(envelope.why, "daemon-unavailable");
      assert.equal(httpStatusForEnvelope(envelope, "POST"), 503);
    }
  });
});

describe("daemon adapter — weave reads fail closed without a daemon", () => {
  it("unreachable daemon (status 0) blocks with daemon-unreachable (R3/R4)", async () => {
    const adapter = new DaemonThreadsAdapter({
      call: async () => ({ ok: false, status: 0, data: null, error: "connect ENOENT" }),
      covenHomeDir: tempDir("phase4-home-"),
    });
    const res = await adapter.listWeaves();
    assert.equal(res.blocked, true);
    assert.equal(res.why, "daemon-unreachable");
    assert.equal(res.meta.verified, false);
  });

  it("a daemon without the read endpoint (pre-.19) blocks with daemon-endpoint-missing", async () => {
    const adapter = new DaemonThreadsAdapter({
      call: async () => ({ ok: false, status: 404, data: null, error: "not found" }),
      covenHomeDir: tempDir("phase4-home-"),
    });
    const res = await adapter.weave(WEAVE_HOLDS);
    assert.equal(res.blocked, true);
    assert.equal(res.why, "daemon-endpoint-missing");
  });

  it("a daemon that answers the contract serves normalized summaries", async () => {
    const adapter = new DaemonThreadsAdapter({
      call: async <T>() =>
        ({
          ok: true,
          status: 200,
          data: [
            {
              weave: {
                id: WEAVE_HOLDS,
                familiar_id: "sage",
                threads: [],
                weave_hash: [1, 2],
                coven_ref: null,
                pattern_descriptor: {
                  name: "identity-surface",
                  protected_surfaces: [],
                  channels_required: [],
                  strand_requirements: [],
                },
              },
              coherence: "Coherent",
            },
          ] as unknown as T,
        }) as { ok: true; status: number; data: T },
      covenHomeDir: tempDir("phase4-home-"),
    });
    const res = await adapter.listWeaves();
    assert.equal(res.blocked, false);
    const weave = res.data?.[0];
    assert.ok(weave && !("kind" in weave));
    assert.equal(weave.familiarId, "sage");
    // An empty weave still rolls up unknown, not healthy.
    assert.equal(weave.tensionRollup.state, "unknown");
  });

  it("a daemon mixed response carries both healthy weaves and degraded familiars", async () => {
    let degradedError = "missing field `principal_key_fingerprint`";
    const adapter = new DaemonThreadsAdapter({
      call: async <T>() =>
        ({
          ok: true,
          status: 200,
          data: [
            {
              weave: { id: WEAVE_HOLDS, familiar_id: "sage", threads: [], weave_hash: [1, 2] },
              coherence: "Coherent",
            },
            {
              degraded: {
                familiarId: "charm",
                reason: "ward-config-unparseable",
                error: degradedError,
              },
            },
          ] as unknown as T,
        }) as { ok: true; status: number; data: T },
      covenHomeDir: tempDir("phase4-home-"),
    });
    const res = await adapter.listWeaves();
    assert.equal(res.blocked, false);
    assert.equal(Array.isArray(res.data), true, "the additive route keeps its list response contract");
    assert.equal(res.data?.length, 2);
    const degraded = res.data?.find((entry) => "kind" in entry);
    assert.equal(degraded?.familiarId, "charm");
    degradedError = "invalid type: integer, expected a string";
    const changed = await adapter.listWeaves();
    assert.notEqual(
      changed.meta.sourceCursor,
      res.meta.sourceCursor,
      "the trace cursor covers changed error evidence",
    );
  });
});

describe("daemon adapter — ward_audit over sqlite", () => {
  async function seededHome(): Promise<string> {
    const home = tempDir("phase4-coven-home-");
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(path.join(home, "coven.sqlite3"));
    db.exec(`
CREATE TABLE ward_audit (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type    TEXT    NOT NULL,
    proposal_id   TEXT,
    familiar_id   TEXT    NOT NULL,
    ward_version  TEXT,
    ward_hash     BLOB    NOT NULL,
    tier          TEXT,
    decision      TEXT    NOT NULL,
    approver      TEXT,
    diff_hash     BLOB,
    files_touched TEXT    NOT NULL,
    channel       TEXT,
    thread_id     TEXT,
    submitted_at  TEXT    NOT NULL,
    decided_at    TEXT    NOT NULL,
    recorded_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO ward_audit (event_type, proposal_id, familiar_id, ward_hash, decision, files_touched, channel, thread_id, submitted_at, decided_at)
VALUES
 ('validation_verdict', NULL, 'echo', X'22224444', 'degrade_to_proposal', '["MEMORY.md"]', 'mutation', '${THREAD_FRAYED}', '2026-07-15T09:00:00Z', '2026-07-15T09:00:01Z'),
 ('proposal_submitted', '${PROPOSAL_OK}', 'echo', X'22224444', 'degrade_to_proposal', '["MEMORY.md"]', 'mutation', '${THREAD_FRAYED}', '2026-07-15T09:00:00Z', '2026-07-15T09:00:01Z'),
 ('validation_verdict', NULL, 'sage', X'11112222', 'permit', '["SOUL.md"]', 'mutation', 'some-other-thread', '2026-07-15T08:00:00Z', '2026-07-15T08:00:01Z');
`);
    db.close();
    return home;
  }

  it("reads rows for a thread newest-first with the max-rowid cursor", async () => {
    const adapter = new DaemonThreadsAdapter({
      call: async () => ({ ok: false, status: 0, data: null }),
      covenHomeDir: await seededHome(),
    });
    const res = await adapter.audit(THREAD_FRAYED);
    assert.equal(res.blocked, false);
    assert.deepEqual(
      res.data?.map((r) => r.id),
      [2, 1],
    );
    assert.equal(res.data?.[0]?.proposalId, PROPOSAL_OK);
    assert.equal(res.data?.[1]?.wardHash, "22224444");
    assert.equal(res.meta.sourceCursor, "ward_audit:3");
    assert.equal(res.meta.verified, true);
  });

  it("reads several threads over one connection, each with its own envelope (#6750)", async () => {
    const adapter = new DaemonThreadsAdapter({
      call: async () => ({ ok: false, status: 0, data: null }),
      covenHomeDir: await seededHome(),
    });
    const res = await adapter.auditMany([THREAD_FRAYED, "some-other-thread", "no-rows"]);
    assert.deepEqual(res[THREAD_FRAYED]?.data?.map((r) => r.id), [2, 1]);
    assert.deepEqual(res["some-other-thread"]?.data?.map((r) => r.id), [3]);
    assert.equal(res["no-rows"]?.blocked, false, "no rows is a verified empty list");
    assert.deepEqual(res["no-rows"]?.data, []);
    for (const envelope of Object.values(res)) assert.equal(envelope.meta.sourceCursor, "ward_audit:3");
  });

  it("a missing store blocks every thread in the batch, each in its own envelope (R4)", async () => {
    const adapter = new DaemonThreadsAdapter({
      call: async () => ({ ok: false, status: 0, data: null }),
      covenHomeDir: tempDir("phase4-no-store-batch-"),
    });
    const res = await adapter.auditMany([THREAD_FRAYED, "other"]);
    assert.deepEqual(Object.keys(res).sort(), [THREAD_FRAYED, "other"].sort());
    for (const envelope of Object.values(res)) {
      assert.equal(envelope.blocked, true);
      assert.equal(envelope.why, "no-audit-store");
    }
  });

  it("blocks the weave audit when the daemon can't list the weave", async () => {
    const adapter = new DaemonThreadsAdapter({
      call: async () => ({ ok: false, status: 0, data: null }),
      covenHomeDir: await seededHome(),
    });
    const res = await adapter.weaveAudit(WEAVE_FRAYED);
    assert.equal(res.blocked, true);
  });

  it("blocks with no-audit-store when the store is missing (R4)", async () => {
    const adapter = new DaemonThreadsAdapter({
      call: async () => ({ ok: false, status: 0, data: null }),
      covenHomeDir: tempDir("phase4-no-store-"),
    });
    const res = await adapter.audit(THREAD_FRAYED);
    assert.equal(res.blocked, true);
    assert.equal(res.why, "no-audit-store");
  });
});

describe("daemon adapter — proposals and decisions", () => {
  function homeWithPending(reviewKind?: "authority" | "coherence"): { home: string; pending: string } {
    const home = tempDir("phase4-decide-home-");
    const pending = path.join(home, "pending");
    mkdirSync(pending);
    writeFileSync(
      path.join(pending, `eeeeeeee-0000-4000-8000-000000000001-${PROPOSAL_OK}.json`),
      JSON.stringify({
        id: PROPOSAL_OK,
        familiar_id: "eeeeeeee-0000-4000-8000-000000000001",
        writer: "familiar:echo",
        channel: "Mutation",
        thread_id: THREAD_FRAYED,
        ...(reviewKind === undefined ? {} : { reviewKind }),
        fray: { Frayed: { strand: null, channel: "Mutation", reason: "ContentHashMismatch" } },
        edits: [{ surface: "MEMORY.md", contents: { encoding: "utf8", data: "proposed" } }],
        staged_at: [2026, 196, 9, 0, 2, 0, 0, 0, 0],
      }),
    );
    return { home, pending };
  }

  function homeWithScheduled(name: string): { home: string; pendingFile: string; staged: unknown; summary: unknown } {
    const home = tempDir(`phase5-${name}-home-`);
    const pending = path.join(home, "pending");
    mkdirSync(pending);
    const { staged, summary } = loadPhase5Pair(name);
    const pendingFile = path.join(pending, `${name}.json`);
    writeFileSync(pendingFile, JSON.stringify(staged));
    return { home, pendingFile, staged, summary };
  }

  it("fails closed when pending changes during the daemon summary request", async () => {
    const { home, pendingFile, summary } = homeWithScheduled("awaiting-human-approval");
    const calls: string[] = [];
    const adapter = new DaemonThreadsAdapter({
      call: async <T>(req: { path: string }) => {
        calls.push(req.path);
        writeFileSync(pendingFile, "{ changed after the staged read");
        return { ok: true, status: 200, data: { proposals: [summary] } as T };
      },
      covenHomeDir: home,
    });

    const res = await adapter.proposals();
    assert.deepEqual(calls, [DAEMON_PROPOSALS_PATH]);
    assert.equal(res.blocked, true);
    assert.equal(res.why, "unparseable");
    assert.equal(res.data, null);
    assert.equal(res.meta.verified, false);
  });

  it("returns joined proposals when the certified pending snapshot stays stable", async () => {
    const { home, summary } = homeWithScheduled("awaiting-human-approval");
    const calls: string[] = [];
    const adapter = new DaemonThreadsAdapter({
      call: async <T>(req: { path: string }) => {
        calls.push(req.path);
        return { ok: true, status: 200, data: { proposals: [summary] } as T };
      },
      covenHomeDir: home,
    });

    const res = await adapter.proposals();
    assert.deepEqual(calls, [DAEMON_PROPOSALS_PATH]);
    assert.equal(res.blocked, false);
    const proposal = res.data?.[0];
    assert.equal(proposal?.parse, "ok");
    assert.equal(proposal?.payload?.edits[0]?.contents.data, "Proposed change for awaiting-human-approval.\n");
    assert.equal(proposal?.authority?.state, "verified");
    if (proposal?.authority?.state !== "verified") return;
    assert.equal(proposal.authority.lifecycle, "awaiting-human-approval");
    assert.equal(proposal.authority.approvalPath.label, "human_required");
  });

  it("accepts the real daemon non-blocked summary shape that omits blockedReason", async () => {
    const { home, summary } = homeWithScheduled("awaiting-human-approval");
    const { blockedReason: _blockedReason, ...realDaemonSummary } = summary as Record<string, unknown>;
    const adapter = new DaemonThreadsAdapter({
      call: async <T>() => ({ ok: true, status: 200, data: { proposals: [realDaemonSummary] } as T }),
      covenHomeDir: home,
    });

    const res = await adapter.proposals();
    const proposal = res.data?.[0];
    assert.ok(proposal);
    const authority = proposal.authority;
    assert.ok(authority);
    assert.equal(authority.state, "verified");
    if (authority.state !== "verified") return;
    assert.equal(authority.lifecycle, "awaiting-human-approval");
    assert.equal(authority.blockedReason, null);
  });

  it("preserves legacy coherence reviewKind from real daemon summaries", async () => {
    const { home } = homeWithPending();
    const adapter = new DaemonThreadsAdapter({
      call: async <T>() =>
        ({
          ok: true,
          status: 200,
          data: {
            proposals: [
              {
                proposalId: PROPOSAL_OK,
                familiarId: "echo",
                writer: "familiar:echo",
                stagedAt: "2026-07-15T09:00:02Z",
                targets: ["MEMORY.md"],
                reviewKind: "coherence",
              },
            ],
          } as T,
        }),
      covenHomeDir: home,
    });

    const res = await adapter.proposals();
    assert.deepEqual(res.data?.[0]?.authority, { state: "legacy", reviewKind: "coherence" });
  });

  it("blocks legacy and scheduled queue reads while the daemon is unavailable", async () => {
    for (const { home } of [homeWithPending("coherence"), homeWithScheduled("awaiting-human-approval")]) {
      const adapter = new DaemonThreadsAdapter({
        call: async () => ({ ok: false, status: 0, data: null, error: "connect ENOENT" }),
        covenHomeDir: home,
      });
      const res = await adapter.proposals();
      assert.equal(res.blocked, true);
      assert.equal(res.meta.verified, false);
      assert.equal(res.why, "daemon-unavailable");
      assert.equal(res.data, null);
    }
  });

  it("fails closed when staged and daemon legacy reviewKind values disagree", async () => {
    const { home } = homeWithPending("authority");
    const adapter = new DaemonThreadsAdapter({
      call: async <T>() =>
        ({
          ok: true,
          status: 200,
          data: {
            proposals: [
              {
                proposalId: PROPOSAL_OK,
                reviewKind: "coherence",
              },
            ],
          } as T,
        }),
      covenHomeDir: home,
    });

    const res = await adapter.proposals();
    assert.deepEqual(res.data?.[0]?.authority, { state: "blocked", why: "daemon-mismatch" });
  });

  it("blocks a scheduled proposal when its daemon join is missing", async () => {
    const { home } = homeWithScheduled("awaiting-human-approval");
    const adapter = new DaemonThreadsAdapter({
      call: async <T>() => ({ ok: true, status: 200, data: { proposals: [] } as T }),
      covenHomeDir: home,
    });

    const res = await adapter.proposals();
    assert.deepEqual(res.data?.[0]?.authority, { state: "blocked", why: "daemon-proposal-missing" });
  });

  it("changes the source cursor when daemon authority metadata changes", async () => {
    const { home, summary } = homeWithScheduled("awaiting-human-approval");
    let daemonData: unknown = { proposals: [] };
    const adapter = new DaemonThreadsAdapter({
      call: async <T>() => ({ ok: true, status: 200, data: daemonData as T }),
      covenHomeDir: home,
    });

    const missing = await adapter.proposals();
    daemonData = { proposals: [summary] };
    const joined = await adapter.proposals();
    assert.notEqual(joined.meta.sourceCursor, missing.meta.sourceCursor);
  });

  it("joins authority from the current daemon paginated envelope", async () => {
    const { home, summary } = homeWithScheduled("awaiting-human-approval");
    const calls: string[] = [];
    const cursor = Buffer.from("first.json").toString("base64url");
    const adapter = new DaemonThreadsAdapter({
      call: async <T>(req: { path: string; timeoutMs?: number; hardTimeoutMs?: number; retryTransportFailure?: boolean }) => {
        assert.equal(req.retryTransportFailure, false);
        assert.ok(req.hardTimeoutMs! > 0);
        assert.equal(req.hardTimeoutMs, req.timeoutMs);
        calls.push(req.path);
        return { ok: true, status: 200, data: (calls.length === 1
          ? { proposals: [{ degraded: { file: "first.json" } }], limit: 1, hasMore: true, nextCursor: cursor }
          : { proposals: [summary], limit: 1, hasMore: false, nextCursor: null }) as T };
      },
      covenHomeDir: home,
    });
    const res = await adapter.proposals();
    assert.equal(res.data?.[0]?.authority?.state, "verified");
    assert.deepEqual(calls, [DAEMON_PROPOSALS_PATH, `${DAEMON_PROPOSALS_PATH}?limit=1&cursor=${cursor}`]);
  });

  it("never publishes partial authority after a malformed, failed or looping page", async () => {
    const cursor = Buffer.from("first.json").toString("base64url");
    for (const mode of ["failed", "repeated", "malformed", "legacy", "duplicate", "changed-pending"]) {
      const { home, summary, pendingFile } = homeWithScheduled("awaiting-human-approval");
      let calls = 0;
      const adapter = new DaemonThreadsAdapter({
        call: async <T>() => {
          calls++;
          if (calls === 1) return { ok: true, status: 200, data: {
            proposals: [summary], limit: 1, hasMore: true, nextCursor: cursor,
          } as T };
          if (mode === "failed") return { ok: false, status: 503, error: "unavailable", data: null };
          if (mode === "changed-pending") writeFileSync(pendingFile, "{}");
          const data = mode === "legacy" ? { proposals: [] }
            : mode === "malformed" ? { proposals: [], limit: 1, hasMore: false, nextCursor: cursor }
            : mode === "repeated" ? { proposals: [{ degraded: {} }], limit: 1, hasMore: true, nextCursor: cursor }
            : { proposals: mode === "duplicate" ? [summary] : [], limit: 1, hasMore: false, nextCursor: null };
          return { ok: true, status: 200, data: data as T };
        },
        covenHomeDir: home,
      });
      const res = await adapter.proposals();
      assert.equal(calls, 2, mode);
      assert.equal(res.blocked, true, mode);
      assert.equal(res.data, null, mode);
      assert.equal(res.meta.verified, false, mode);
    }
  });

  it("bounds pagination and discards authority when the response exceeds the total deadline", async (t) => {
    const { home, summary } = homeWithScheduled("awaiting-human-approval");
    let calls = 0;
    const bounded = new DaemonThreadsAdapter({
      call: async <T>() => {
        calls++;
        return { ok: true, status: 200, data: {
          proposals: calls === 1 ? [summary] : [{ degraded: {} }], limit: 1, hasMore: true,
          nextCursor: Buffer.from(`${String(calls).padStart(3, "0")}.json`).toString("base64url"),
        } as T };
      }, covenHomeDir: home,
    });
    const exhausted = await bounded.proposals();
    assert.equal(calls, 64);
    assert.equal(exhausted.blocked, true);
    assert.equal(exhausted.data, null);

    let now = 0;
    t.mock.method(performance, "now", () => now);
    const delayed = new DaemonThreadsAdapter({
      call: async <T>() => {
        now = 11;
        return { ok: true, status: 200, data: { proposals: [summary] } as T };
      }, covenHomeDir: home, timeoutMs: 10,
    });
    const expired = await delayed.proposals();
    assert.equal(expired.blocked, true);
    assert.equal(expired.data, null);
  });

  it("rejects malformed pagination metadata and duplicate proposal IDs", async () => {
    const { home, summary } = homeWithScheduled("awaiting-human-approval");
    const valid = { proposals: [summary], limit: 64, hasMore: false, nextCursor: null };
    for (const data of [
      { ...valid, limit: 65 }, { ...valid, limit: 0 }, { ...valid, hasMore: "false" },
      { ...valid, nextCursor: "unexpected" }, { ...valid, extra: true },
      { ...valid, proposals: [summary, summary] },
      { ...valid, limit: 1, hasMore: true, nextCursor: Buffer.from("../bad.json").toString("base64url") },
      { ...valid, limit: 1, hasMore: true, nextCursor: "%%%" },
    ]) {
      const adapter = new DaemonThreadsAdapter({
        call: async <T>() => ({ ok: true, status: 200, data: data as T }), covenHomeDir: home,
      });
      const res = await adapter.proposals();
      assert.equal(res.blocked, true);
      assert.equal(res.why, "unparseable");
      assert.equal(res.data, null);
    }
  });

  it("accepts only the daemon's real proposals envelope shape", async () => {
    const { home, summary } = homeWithScheduled("awaiting-human-approval");
    for (const data of [[summary], { proposals: [summary], extra: "contract drift" }]) {
      const adapter = new DaemonThreadsAdapter({
        call: async <T>() => ({ ok: true, status: 200, data: data as T }),
        covenHomeDir: home,
      });

      const res = await adapter.proposals();
      assert.equal(res.meta.verified, false);
      assert.equal(res.why, "unparseable");
      assert.equal(res.data, null);
    }
  });

  it("blocks a joined proposal when daemon metadata mismatches staged authority", async () => {
    const { home, summary } = homeWithScheduled("mismatched");
    const adapter = new DaemonThreadsAdapter({
      call: async <T>() => ({ ok: true, status: 200, data: { proposals: [summary] } as T }),
      covenHomeDir: home,
    });

    const res = await adapter.proposals();
    assert.deepEqual(res.data?.[0]?.authority, { state: "blocked", why: "daemon-mismatch" });
  });

  it("blocks a joined proposal with an unknown daemon lifecycle", async () => {
    const { home, summary } = homeWithScheduled("unknown");
    const adapter = new DaemonThreadsAdapter({
      call: async <T>() => ({ ok: true, status: 200, data: { proposals: [summary] } as T }),
      covenHomeDir: home,
    });

    const res = await adapter.proposals();
    assert.deepEqual(res.data?.[0]?.authority, { state: "blocked", why: "unknown-lifecycle" });
  });

  it("reads staged proposals from ~/.coven/pending", async () => {
    const { home } = homeWithPending();
    const adapter = new DaemonThreadsAdapter({
      call: async <T>() => ({ ok: true, status: 200, data: { proposals: [] } as T }),
      covenHomeDir: home,
    });
    const res = await adapter.proposals();
    assert.equal(res.data?.length, 1);
    assert.equal(res.data?.[0]?.payload?.id, PROPOSAL_OK);
  });

  it("a bare home requires a live empty daemon summary; no home at all is blocked", async () => {
    const home = tempDir("phase4-bare-home-");
    const adapter = new DaemonThreadsAdapter({
      call: async <T>() => ({ ok: true, status: 200, data: { proposals: [] } as T }),
      covenHomeDir: home,
    });
    assert.deepEqual((await adapter.proposals()).data, []);

    const gone = new DaemonThreadsAdapter({
      call: async () => ({ ok: false, status: 0, data: null }),
      covenHomeDir: path.join(home, "does-not-exist"),
    });
    const blocked = await gone.proposals();
    assert.equal(blocked.blocked, true);
    assert.equal(blocked.why, "daemon-unavailable");
  });

  it("an unreadable pending listing fails closed in daemon mode too, never throws", async () => {
    const home = tempDir("phase4-home-unreadable-");
    writeFileSync(path.join(home, "pending"), "not a directory");
    const adapter = new DaemonThreadsAdapter({
      call: async () => ({ ok: false, status: 0, data: null }),
      covenHomeDir: home,
    });
    const res = await adapter.proposals();
    assert.equal(res.blocked, true);
    assert.equal(res.why, "unparseable");
    assert.equal(res.meta.verified, false);
    assert.equal(res.data, null);
  });

  it("approve forwards the exact expected revision and note without touching the pending file", async () => {
    const { home, pending } = homeWithPending();
    const file = path.join(pending, `eeeeeeee-0000-4000-8000-000000000001-${PROPOSAL_OK}.json`);
    const before = readFileSync(file, "utf8");
    const calls: { method?: string; path: string; body?: unknown }[] = [];
    const adapter = new DaemonThreadsAdapter({
      call: async <T>(req: { method?: string; path: string; body?: unknown }) => {
        calls.push(req);
        return { ok: true, status: 200, data: { applied: true } as unknown as T };
      },
      covenHomeDir: home,
    });
    const res = await adapter.approve(PROPOSAL_OK, PROPOSAL_REVISION, "looks right");
    assert.equal(res.blocked, false);
    assert.deepEqual(res.data, { applied: true });
    assert.deepEqual(calls, [
      {
        method: "POST",
        path: `/api/v1/threads/proposals/${PROPOSAL_OK}/approve`,
        body: { expectedRevision: PROPOSAL_REVISION, note: "looks right" },
        timeoutMs: 4000,
      },
    ]);
    // Forward-only: removing the staged file is the daemon's job.
    assert.equal(readFileSync(file, "utf8"), before, "pending file untouched by the forwarder");
    assert.ok(pending.length > 0);
  });

  it("preserves legacy decision body shapes when revision or note is omitted", async () => {
    const { home } = homeWithPending();
    const calls: { body?: unknown }[] = [];
    const adapter = new DaemonThreadsAdapter({
      call: async <T>(req: { body?: unknown }) => {
        calls.push(req);
        return { ok: true, status: 200, data: {} as T };
      },
      covenHomeDir: home,
    });

    await adapter.approve(PROPOSAL_OK);
    await adapter.reject(PROPOSAL_OK, undefined, "legacy note");
    await adapter.approve(PROPOSAL_OK, PROPOSAL_REVISION);

    assert.deepEqual(calls.map((call) => call.body), [
      {},
      { note: "legacy note" },
      { expectedRevision: PROPOSAL_REVISION },
    ]);
  });

  it("R5: decision fails closed when the daemon is unreachable", async () => {
    const { home } = homeWithPending();
    const adapter = new DaemonThreadsAdapter({
      call: async () => ({ ok: false, status: 0, data: null, error: "timeout" }),
      covenHomeDir: home,
    });
    const res = await adapter.reject(PROPOSAL_OK);
    assert.equal(res.blocked, true);
    assert.equal(res.why, "daemon-unreachable");
    assert.equal(httpStatusForEnvelope(res, "POST"), 503);
  });

  it("§3.7: a daemon revalidation refusal surfaces verbatim as proposal-refused (409), not transport", async () => {
    const { home } = homeWithPending();
    const adapter = new DaemonThreadsAdapter({
      call: async <T>() => ({
        ok: false,
        status: 409,
        data: { blocked: true, why: "proposal-revalidation-failed", verdict: { DegradeToProposal: {} } } as unknown as T,
      }),
      covenHomeDir: home,
    });
    const res = await adapter.approve(PROPOSAL_OK, undefined, "reviewed");
    assert.equal(res.blocked, true);
    assert.equal(res.why, "proposal-refused");
    assert.equal(httpStatusForEnvelope(res, "POST"), 409);
  });

  it("§3.7: the daemon's own proposal-not-found and proposal-corrupt map to their semantic whys", async () => {
    const { home } = homeWithPending();
    const notFound = new DaemonThreadsAdapter({
      call: async <T>() => ({ ok: false, status: 404, data: { blocked: true, why: "proposal-not-found" } as unknown as T }),
      covenHomeDir: home,
    });
    const nf = await notFound.approve(PROPOSAL_OK);
    assert.equal(nf.why, "not-found");
    assert.equal(httpStatusForEnvelope(nf, "POST"), 404);

    const corrupt = new DaemonThreadsAdapter({
      call: async <T>() => ({ ok: false, status: 409, data: { blocked: true, why: "proposal-corrupt" } as unknown as T }),
      covenHomeDir: home,
    });
    const co = await corrupt.reject(PROPOSAL_OK);
    assert.equal(co.why, "proposal-corrupt");
    assert.equal(httpStatusForEnvelope(co, "POST"), 409);
  });

  it("a bodyless daemon 404 still reads as daemon-endpoint-missing (pre-#408 daemon)", async () => {
    const { home } = homeWithPending();
    const adapter = new DaemonThreadsAdapter({
      call: async () => ({ ok: false, status: 404, data: null }),
      covenHomeDir: home,
    });
    const res = await adapter.approve(PROPOSAL_OK);
    assert.equal(res.blocked, true);
    assert.equal(res.why, "daemon-endpoint-missing");
    assert.equal(httpStatusForEnvelope(res, "POST"), 503);
  });

  it("R6: a corrupt staged proposal answers proposal-corrupt (409), decision never forwarded", async () => {
    const home = tempDir("phase4-corrupt-home-");
    mkdirSync(path.join(home, "pending"));
    const corruptId = "dddddddd-0001-4001-8001-000000000001";
    writeFileSync(
      path.join(home, "pending", `eeeeeeee-0000-4000-8000-000000000001-${corruptId}.json`),
      "{ not json",
    );
    let forwarded = false;
    const adapter = new DaemonThreadsAdapter({
      call: async <T>() => {
        forwarded = true;
        return { ok: true, status: 200, data: {} as unknown as T };
      },
      covenHomeDir: home,
    });
    const res = await adapter.approve(corruptId);
    assert.equal(res.blocked, true);
    assert.equal(res.why, "proposal-corrupt");
    assert.equal(httpStatusForEnvelope(res, "POST"), 409);
    assert.equal(forwarded, false, "corrupt proposals must never reach the daemon");
  });

  it("rejects non-UUID ids before any filesystem or daemon interaction", async () => {
    const adapter = new DaemonThreadsAdapter({
      call: async () => ({ ok: false, status: 0, data: null }),
      covenHomeDir: tempDir("phase4-ids-"),
    });
    const res = await adapter.approve("../../../etc/passwd");
    assert.equal(res.blocked, true);
    assert.equal(res.why, "invalid-id");
    assert.equal(httpStatusForEnvelope(res, "POST"), 400);
  });

  it("unknown proposal id answers not-found (404)", async () => {
    const { home } = homeWithPending();
    const adapter = new DaemonThreadsAdapter({
      call: async () => ({ ok: false, status: 0, data: null }),
      covenHomeDir: home,
    });
    const res = await adapter.approve("99999999-9999-4999-8999-999999999999");
    assert.equal(res.blocked, true);
    assert.equal(res.why, "not-found");
    assert.equal(httpStatusForEnvelope(res, "GET"), 404);
  });
});

describe("adapter selection (daemon default since PR #382 + coven#408; fixtures by override)", () => {
  it("defaults to daemon; env flips to fixtures; timeout scenario honored in fixtures mode", () => {
    const prevAdapter = process.env.COVEN_THREADS_ADAPTER;
    const prevScenario = process.env.COVEN_THREADS_FIXTURE_SCENARIO;
    try {
      delete process.env.COVEN_THREADS_ADAPTER;
      delete process.env.COVEN_THREADS_FIXTURE_SCENARIO;
      assert.equal(activeThreadsAdapter().kind, "daemon");
      process.env.COVEN_THREADS_ADAPTER = "daemon";
      assert.equal(activeThreadsAdapter().kind, "daemon");
      process.env.COVEN_THREADS_ADAPTER = "fixtures";
      assert.equal(activeThreadsAdapter().kind, "fixtures");
      process.env.COVEN_THREADS_FIXTURE_SCENARIO = "daemon-timeout";
      assert.equal(activeThreadsAdapter().kind, "fixtures");
    } finally {
      if (prevAdapter === undefined) delete process.env.COVEN_THREADS_ADAPTER;
      else process.env.COVEN_THREADS_ADAPTER = prevAdapter;
      if (prevScenario === undefined) delete process.env.COVEN_THREADS_FIXTURE_SCENARIO;
      else process.env.COVEN_THREADS_FIXTURE_SCENARIO = prevScenario;
    }
  });
});

describe("fail-closed sweep: no adapter state renders healthy from unverifiable input", () => {
  it("every blocked envelope is unverified with null data", async () => {
    const cases: ThreadsEnvelope<unknown>[] = [
      await new FixturesThreadsAdapter({ scenario: "daemon-timeout" }).listWeaves(),
      await new FixturesThreadsAdapter({ root: tempDir("phase4-sweep-") }).listWeaves(),
      await new FixturesThreadsAdapter().weave("99999999-9999-4999-8999-999999999999"),
      await new FixturesThreadsAdapter().approve(PROPOSAL_OK),
      await new DaemonThreadsAdapter({
        call: async () => ({ ok: false, status: 0, data: null }),
        covenHomeDir: tempDir("phase4-sweep-home-"),
      }).listWeaves(),
    ];
    for (const envelope of cases) {
      assert.equal(envelope.blocked, true);
      assert.equal(envelope.data, null);
      assert.equal(envelope.meta.verified, false);
      assert.ok(envelope.why, "every blocked envelope names why");
    }
  });

  it("fixture weave-unknown rolls up unknown at the rail — R1 end to end", async () => {
    const res = await new FixturesThreadsAdapter().listWeaves("cody");
    const weave = res.data?.[0];
    assert.ok(weave && !("kind" in weave));
    assert.equal(weave.tensionRollup.state, "unknown");
    assert.equal(weave.coherence, "unknown");
  });
});

describe("phase 5 proposal fixtures", () => {
  const verifiedCases = [
    ["awaiting-human-approval", "awaiting-human-approval", ["approve", "reject"], null, "human_required"],
    ["veto-window-open", "veto-window-open", ["reject"], null, "familiar_review"],
    ["ready-for-replay", "ready-for-replay", [], null, "familiar_review"],
    ["blocked", "blocked", [], "daemon-reported-block", "human_review"],
  ] as const;

  for (const [name, lifecycle, decisions, blockedReason, label] of verifiedCases) {
    it(`${name}: staged envelope and daemon summary normalize to a verified lifecycle`, () => {
      const { staged, summary } = loadPhase5Pair(name);
      assert.equal(canonicalProposalRevision(staged), (summary as { proposalRevision: string }).proposalRevision);
      const view = normalizeProposal(`${name}.staged-envelope.json`, staged, summary);
      assert.equal(view.parse, "ok");
      assert.equal(view.authority.state, "verified");
      if (view.authority.state !== "verified") return;
      assert.equal(view.authority.lifecycle, lifecycle);
      assert.deepEqual(view.authority.availableDecisions, decisions);
      assert.equal(view.authority.blockedReason, blockedReason);
      assert.equal(view.authority.approvalPath.label, label);
    });
  }

  it("unavailable metadata normalizes to blocked with no decisions", () => {
    const { staged, summary } = loadPhase5Pair("unavailable");
    assert.equal(summary, null);
    const view = normalizeProposal("unavailable.staged-envelope.json", staged, summary);
    assert.equal(view.authority.state, "blocked");
    assert.equal(view.authority.state === "blocked" ? view.authority.why : "", "daemon-unavailable");
    assertHasNoDecisions(view.authority);
  });

  it("mismatched metadata normalizes to blocked with no decisions", () => {
    const { staged, summary } = loadPhase5Pair("mismatched");
    assert.equal(canonicalProposalRevision(staged), (summary as { proposalRevision: string }).proposalRevision);
    const view = normalizeProposal("mismatched.staged-envelope.json", staged, summary);
    assert.equal(view.authority.state, "blocked");
    assert.equal(view.authority.state === "blocked" ? view.authority.why : "", "daemon-mismatch");
    assertHasNoDecisions(view.authority);
  });

  it("unknown metadata normalizes to blocked with no decisions", () => {
    const { staged, summary } = loadPhase5Pair("unknown");
    assert.equal(canonicalProposalRevision(staged), (summary as { proposalRevision: string }).proposalRevision);
    const view = normalizeProposal("unknown.staged-envelope.json", staged, summary);
    assert.equal(view.authority.state, "blocked");
    assert.equal(view.authority.state === "blocked" ? view.authority.why : "", "unknown-lifecycle");
    assertHasNoDecisions(view.authority);
  });
});
