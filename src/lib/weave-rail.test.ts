// Behavioral tests for the weave rail / thread pane view models — the
// fail-closed rendering rules (spec §4) at the layer components consume:
// R1 (unknown -> blocked pill), R3 (timeout -> blocked surface / stale
// banner), R8 (meta missing -> blocked), R9 (stale banner), R11 (not-found
// blocked). Components render exactly these derivations (pinned in
// src/components/weave-rail.test.ts / thread-pane.test.ts).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import {
  blockedMessage,
  decisionsEnabled,
  paneModel,
  pillForCoherence,
  pillForTension,
  railModel,
  shortHash,
  surfaceStateFromPayload,
  traceForTension,
  traceForWeave,
  traceForDegradedFamiliar,
  degradedCause,
  groupDegradedByCause,
  repairModel,
  statusFilterUseful,
  withFreshness,
  msUntilStale,
  shouldRevalidate,
  REVALIDATE_INTERVAL_MS,
  parseWeavesQuery,
  weavesQuery,
  weavesHrefFrom,
  matchesScope,
  inFamiliarScope,
  familiarScopeLabel,
  rankRailEntries,
  scopeForTally,
  searchMatchHint,
  weaveVerdict,
  threadVerdict,
  WEAVES_GLOSSARY,
  auditStatesFromBatch,
  weaveTallies,
  ALL_WEAVES_SCOPE,
} from "./weave-rail.ts";
import { makeThreadsMeta, okEnvelope, blockedEnvelope } from "./threads-read.ts";
import type { AuditEntryView, DegradedFamiliarView, TensionView, ThreadsMeta, WeaveDetail, WeaveSummary } from "./threads-read.ts";

const FRESH = new Date("2026-07-15T09:00:00Z");

function meta(overrides: Partial<ThreadsMeta> = {}): ThreadsMeta {
  return {
    ...makeThreadsMeta({
      adapter: "fixtures",
      sourceCursor: "weave:abc",
      verified: true,
      observedAt: FRESH,
    }),
    ...overrides,
  };
}

const HOLDS: TensionView = { state: "holds" };
const FRAYED: TensionView = {
  state: "frayed",
  strand: "s-1",
  channel: "mutation",
  reason: { kind: "content-hash-mismatch" },
  detectedAt: "2026-07-15T09:00:00.000Z",
};
const SNAPPED: TensionView = {
  state: "snapped",
  channel: "mutation",
  reason: { kind: "revoked" },
  at: "2026-07-15T08:30:00.000Z",
};
const UNKNOWN: TensionView = { state: "unknown", why: "unparseable" };

describe("pillForTension — every tension state maps to an honest pill", () => {
  it("holds / frayed / snapped map to their own tones", () => {
    assert.equal(pillForTension(HOLDS).tone, "holds");
    assert.equal(pillForTension(FRAYED).tone, "frayed");
    assert.equal(pillForTension(SNAPPED).tone, "snapped");
  });

  it("R1: unknown renders the blocked pill, never a healthy one", () => {
    const pill = pillForTension(UNKNOWN);
    assert.equal(pill.tone, "blocked");
    assert.equal(pill.label, "Blocked");
    assert.match(pill.detail, /cannot verify/i);
  });

  it("stale renders its own tone with last-known framing", () => {
    const pill = pillForTension({ state: "stale", lastKnown: HOLDS, observedAt: "2026-07-15T09:00:00Z" });
    assert.equal(pill.tone, "stale");
    assert.match(pill.detail, /last-known/i);
  });

  it("frayed detail says what it means for writes; the reason stays in the trace (#6749)", () => {
    assert.match(pillForTension(FRAYED).detail, /wait for your approval/);
    assert.doesNotMatch(pillForTension(FRAYED).detail, /content-hash-mismatch/);
    assert.match(traceForTension(FRAYED, meta()).evidence.join("\n"), /content-hash-mismatch/, "no information lost");
  });
});

describe("pillForCoherence — predicate result, blocked when unknown", () => {
  it("coherent/degraded/broken map to their tones", () => {
    assert.equal(pillForCoherence("coherent").tone, "holds");
    assert.equal(pillForCoherence("degraded").tone, "frayed");
    assert.equal(pillForCoherence("broken").tone, "snapped");
  });

  it("unknown coherence is blocked (R1)", () => {
    assert.equal(pillForCoherence("unknown").tone, "blocked");
  });
});

describe("surfaceStateFromPayload — envelope to render state", () => {
  const weaves: WeaveSummary[] = [];

  it("a fresh verified envelope is ready with no banners", () => {
    const state = surfaceStateFromPayload<WeaveSummary[]>(
      okEnvelope(weaves, { ...meta(), adapter: "daemon" }),
      FRESH,
    );
    assert.equal(state.kind, "ready");
    assert.deepEqual(state.kind === "ready" ? state.banners : null, []);
  });

  it("rejects malformed freshness metadata before enabling decisions", () => {
    for (const invalid of [
      { observedAt: "invalid" }, { observedAt: "" },
      { staleAfter: "invalid" }, { staleAfter: "2026-07-14T00:00:00Z" },
      { sourceCursor: "" }, { sourceCursor: "   " },
    ]) {
      const state = surfaceStateFromPayload(okEnvelope([], meta({ adapter: "daemon", ...invalid })), FRESH);
      assert.equal(state.kind, "blocked", JSON.stringify(invalid));
      assert.equal(decisionsEnabled(state), false);
    }
  });

  it("fixtures adapter always carries the honest fixture-data banner", () => {
    const state = surfaceStateFromPayload<WeaveSummary[]>(okEnvelope(weaves, meta()), FRESH);
    assert.equal(state.kind, "ready");
    const banners = state.kind === "ready" ? state.banners : [];
    assert.equal(banners[0]?.kind, "fixture-data");
  });

  it("R9: past staleAfter the surface carries a stale banner", () => {
    const state = surfaceStateFromPayload<WeaveSummary[]>(
      okEnvelope(weaves, meta()),
      new Date("2026-07-15T09:01:00Z"),
    );
    assert.equal(state.kind, "ready");
    const kinds = state.kind === "ready" ? state.banners.map((b) => b.kind) : [];
    assert.ok(kinds.includes("stale"), `stale banner present, got ${kinds.join(",")}`);
  });

  it("R3: a blocked envelope renders the blocked surface with its named why", () => {
    const state = surfaceStateFromPayload<WeaveSummary[]>(
      blockedEnvelope("daemon-timeout", meta()),
      FRESH,
    );
    assert.equal(state.kind, "blocked");
    assert.equal(state.kind === "blocked" ? state.why : "", "daemon-timeout");
    assert.match(state.kind === "blocked" ? state.message : "", /timed out/i);
  });

  it("R8: a payload without envelope shape or meta is blocked as meta-missing", () => {
    for (const payload of [null, "nope", {}, { data: [], blocked: false }, { data: [], blocked: false, meta: { adapter: "daemon" } }]) {
      const state = surfaceStateFromPayload(payload, FRESH);
      assert.equal(state.kind, "blocked", `payload ${JSON.stringify(payload)} must block`);
      assert.equal(state.kind === "blocked" ? state.why : "", "meta-missing");
    }
  });

  it("R8: verified:false on a non-blocked envelope is a contract violation — blocked", () => {
    const state = surfaceStateFromPayload<WeaveSummary[]>(
      { data: weaves, meta: meta({ verified: false }), blocked: false },
      FRESH,
    );
    assert.equal(state.kind, "blocked");
  });

  it("R8: a meta with an unknown adapter is a contract violation — blocked, decisions stay off", () => {
    const forged = { ...meta(), adapter: "mystery" } as unknown as ThreadsMeta;
    const state = surfaceStateFromPayload<WeaveSummary[]>(
      { data: weaves, meta: forged, blocked: false },
      FRESH,
    );
    assert.equal(state.kind, "blocked");
    assert.equal(state.kind === "blocked" ? state.why : "", "meta-missing");
    assert.equal(decisionsEnabled(state), false);
  });

  it("R11: not-found blocks with its own message, never an empty-healthy list", () => {
    const state = surfaceStateFromPayload<WeaveSummary[]>(blockedEnvelope("not-found", meta()), FRESH);
    assert.equal(state.kind, "blocked");
    assert.match(state.kind === "blocked" ? state.message : "", /blocked, not as empty/i);
  });

  it("every blocked why has copy and the fallback is honest", () => {
    for (const why of [
      "daemon-unreachable",
      "daemon-unavailable",
      "daemon-endpoint-missing",
      "daemon-timeout",
      "no-fixture",
      "no-audit-store",
      "unparseable",
      "meta-missing",
      "not-found",
    ]) {
      assert.ok(blockedMessage(why).length > 10, `copy for ${why}`);
    }
    assert.match(blockedMessage("something-new"), /treated as blocked/i);
  });
});

describe("decisionsEnabled — approvals disabled on anything but fresh verified state", () => {
  it("enabled only for ready with zero banners", () => {
    const ready = surfaceStateFromPayload<WeaveSummary[]>(
      okEnvelope([], { ...meta(), adapter: "daemon" }),
      FRESH,
    );
    assert.equal(decisionsEnabled(ready), true);
  });

  it("disabled for fixtures (no daemon), stale, blocked, loading", () => {
    const fixture = surfaceStateFromPayload<WeaveSummary[]>(okEnvelope([], meta()), FRESH);
    const stale = surfaceStateFromPayload<WeaveSummary[]>(
      okEnvelope([], { ...meta(), adapter: "daemon" }),
      new Date("2026-07-15T09:01:00Z"),
    );
    const blocked = surfaceStateFromPayload<WeaveSummary[]>(blockedEnvelope("daemon-timeout", meta()), FRESH);
    assert.equal(decisionsEnabled(fixture), false);
    assert.equal(decisionsEnabled(stale), false);
    assert.equal(decisionsEnabled(blocked), false);
    assert.equal(decisionsEnabled({ kind: "loading" }), false);
  });
});

describe("trace-to-source — pills open predicate evidence, never descriptor content", () => {
  const weave: WeaveSummary = {
    id: "w-1",
    familiarId: "echo",
    threadCount: 2,
    tensionRollup: FRAYED,
    coherence: "degraded",
    degradedSurfaces: ["MEMORY.md"],
    weaveHash: "22224444",
  };

  it("weave trace carries coherence, rollup, hash, degraded surfaces, and source", () => {
    const trace = traceForWeave(weave, meta());
    assert.match(trace.evidence.join("\n"), /coherence: degraded \(predicate result\)/);
    assert.match(trace.evidence.join("\n"), /tension rollup: frayed/);
    assert.match(trace.evidence.join("\n"), /weave_hash: 22224444/);
    assert.match(trace.evidence.join("\n"), /degraded surfaces: MEMORY\.md/);
    assert.equal(trace.source.cursor, "weave:abc");
    assert.equal(trace.source.adapter, "fixtures");
  });

  it("frayed tension trace names strand, channel, reason, and detection time", () => {
    const trace = traceForTension(FRAYED, meta());
    const text = trace.evidence.join("\n");
    assert.match(text, /reason: content-hash-mismatch/);
    assert.match(text, /blamed strand: s-1/);
    assert.match(text, /channel: mutation/);
  });

  it("unknown tension trace says fail-closed explicitly", () => {
    assert.match(traceForTension(UNKNOWN, meta()).evidence.join("\n"), /fail-closed/);
  });

  it("R12 degraded familiar trace carries the sanitized ward parse error", () => {
    const degraded: DegradedFamiliarView = {
      kind: "degraded-familiar",
      familiarId: "charm",
      reason: "ward-config-unparseable",
      error: "missing field `principal_key_fingerprint`",
    };
    const trace = traceForDegradedFamiliar(degraded, meta());
    const text = trace.evidence.join("\n");
    assert.match(text, /familiar: charm/);
    assert.match(text, /reason: ward-config-unparseable/);
    assert.match(text, /error: missing field `principal_key_fingerprint`/);
    assert.match(text, /fail-closed/);
  });
});

describe("rail + pane models", () => {
  it("railModel collects sorted unique familiars for the filter", () => {
    const summaries = ["nova", "echo", "echo", ""].map(
      (familiarId, i): WeaveSummary => ({
        id: `w-${i}`,
        familiarId,
        threadCount: 0,
        tensionRollup: UNKNOWN,
        coherence: "unknown",
        degradedSurfaces: [],
        weaveHash: "",
      }),
    );
    assert.deepEqual(railModel(summaries).familiars, ["echo", "nova"]);
  });

  it("R12 railModel includes degraded familiar ids without fabricating weaves", () => {
    const model = railModel([
      {
        kind: "degraded-familiar",
        familiarId: "charm",
        reason: "ward-config-unparseable",
        error: "missing field `principal_key_fingerprint`",
      },
    ]);
    assert.deepEqual(model.familiars, ["charm"]);
    assert.equal(model.degraded[0]?.familiarId, "charm");
    assert.equal(model.weaves.length, 0);
  });

  it("paneModel sorts threads worst-first: snapped > frayed > unknown > holds", () => {
    const detail: WeaveDetail = {
      id: "w-1",
      familiarId: "echo",
      threadCount: 4,
      tensionRollup: SNAPPED,
      coherence: "degraded",
      degradedSurfaces: [],
      weaveHash: "ff",
      threads: [HOLDS, UNKNOWN, SNAPPED, FRAYED].map((tension, i) => ({
        id: `t-${i}`,
        weaveId: "w-1",
        surface: "SOUL.md",
        writer: "familiar:echo",
        tension,
        holdsUnder: [],
        requiredStrands: {},
        strandCount: 0,
        createdAt: null,
      })),
      patternDescriptor: null,
      covenRef: null,
    };
    assert.deepEqual(
      paneModel(detail).threads.map((t) => t.tension.state),
      ["snapped", "frayed", "unknown", "holds"],
    );
  });

  it("shortHash truncates with an ellipsis and is honest about absence", () => {
    assert.equal(shortHash("aabbccddeeff00112233"), "aabbccddeeff…");
    assert.equal(shortHash("aabb"), "aabb");
    assert.equal(shortHash(""), "(unavailable)");
  });
});

describe("degraded familiar repair — one cause, one fix path (#6744)", () => {
  const remnant = (familiarId: string, n: number): DegradedFamiliarView => ({
    kind: "degraded-familiar",
    familiarId,
    reason: "ward-config-unparseable",
    error: `ward.toml still carries a retired [protected].invariants remnant (${n} declaration(s)); move these declarations into [[identity_invariant]] tables`,
  });
  const other: DegradedFamiliarView = {
    kind: "degraded-familiar",
    familiarId: "charm",
    reason: "ward-config-unparseable",
    error: "missing field `principal_key_fingerprint`",
  };

  it("classifies the retired-invariants remnant regardless of its declaration count", () => {
    const a = degradedCause(remnant("nova", 2));
    const b = degradedCause(remnant("sage", 5));
    assert.equal(a.id, "retired-invariants");
    assert.equal(a.key, b.key);
    assert.match(a.title, /retired format/);
  });

  it("classifies an unarchived backup as its own cause", () => {
    const cause = degradedCause({
      ...other,
      error:
        "ward.toml.v01.bak carries identity invariant declarations but active ward.toml has none; review the backup and migrate supported [[identity_invariant]] entries",
    });
    assert.equal(cause.id, "backup-invariants");
  });

  it("keeps an unrecognized error as its own group, keyed by reason and exact error", () => {
    const cause = degradedCause(other);
    assert.equal(cause.id, "other");
    assert.notEqual(cause.key, degradedCause({ ...other, error: "different" }).key);
    assert.notEqual(cause.key, degradedCause({ ...other, reason: "ward-config-unreadable" }).key);
  });

  it("groups shared causes once, largest group first, familiars in name order", () => {
    const groups = groupDegradedByCause([remnant("sage", 5), other, remnant("nova", 2), remnant("astra", 1)]);
    assert.equal(groups.length, 2);
    assert.equal(groups[0]?.cause.id, "retired-invariants");
    assert.deepEqual(groups[0]?.entries.map((e) => e.familiarId), ["astra", "nova", "sage"]);
    assert.deepEqual(groups[1]?.entries.map((e) => e.familiarId), ["charm"]);
  });

  it("builds a repair model that names the file, the count, and copyable guidance", () => {
    const model = repairModel(remnant("nova", 2));
    assert.equal(model.declarationCount, 2);
    assert.match(model.steps.join("\n"), /ward\.toml/);
    assert.match(model.steps.join("\n"), /~\/\.coven\/workspaces\/familiars\/nova\//);
    assert.match(model.example ?? "", /\[\[identity_invariant\]\]/);
    assert.match(model.example ?? "", /fact = "name"/);
    assert.match(model.example ?? "", /fact = "person"/);
    assert.match(model.steps.at(-1) ?? "", /Check again/);
  });

  it("R12: the repair model never carries threads and keeps the daemon error verbatim", () => {
    const model = repairModel(other);
    assert.equal("threads" in model, false);
    assert.equal(model.reported, other.error);
    assert.equal(model.example, null);
    assert.equal(model.declarationCount, null);
  });

  it("offers a status filter only when it can split the list", () => {
    assert.equal(statusFilterUseful([remnant("nova", 2), other]), false, "all blocked: one bucket");
    const coherent: WeaveSummary = {
      id: "w-1", familiarId: "sage", threadCount: 1, tensionRollup: { state: "holds" },
      coherence: "coherent", degradedSurfaces: [], weaveHash: "ab",
    };
    assert.equal(statusFilterUseful([coherent]), false, "all healthy: one bucket");
    assert.equal(statusFilterUseful([coherent, other]), true);
  });
});

describe("freshness over time — the stale banner does not wait for a fetch (#6745)", () => {
  const observedAt = new Date("2026-07-15T09:00:00Z");
  const fresh = () =>
    surfaceStateFromPayload<string[]>(
      okEnvelope(["w"], makeThreadsMeta({ adapter: "daemon", sourceCursor: "c", verified: true, observedAt, ttlMs: 30_000 })),
      observedAt,
    );

  it("R9: a ready state gains the stale banner once the clock passes staleAfter", () => {
    const state = fresh();
    assert.equal(state.kind, "ready");
    assert.equal(withFreshness(state, new Date(observedAt.getTime() + 29_000)).kind, "ready");
    assert.deepEqual(
      (withFreshness(state, new Date(observedAt.getTime() + 29_000)) as { banners: unknown[] }).banners,
      [],
    );
    const later = withFreshness(state, new Date(observedAt.getTime() + 31_000));
    assert.equal(later.kind, "ready");
    assert.deepEqual(
      later.kind === "ready" ? later.banners.map((b) => b.kind) : [],
      ["stale"],
    );
    assert.equal(decisionsEnabled(later), false, "decisions stay off while stale");
  });

  it("keeps the fixture banner and never removes one the payload earned", () => {
    const fixtures = surfaceStateFromPayload<string[]>(
      okEnvelope(["w"], makeThreadsMeta({ adapter: "fixtures", sourceCursor: "c", verified: true, observedAt, ttlMs: 30_000 })),
      observedAt,
    );
    const later = withFreshness(fixtures, new Date(observedAt.getTime() + 60_000));
    assert.deepEqual(later.kind === "ready" ? later.banners.map((b) => b.kind) : [], ["fixture-data", "stale"]);
  });

  it("leaves loading and blocked states untouched", () => {
    assert.deepEqual(withFreshness({ kind: "loading" }, observedAt), { kind: "loading" });
    const blocked = surfaceStateFromPayload<string[]>({ nope: true }, observedAt);
    assert.equal(withFreshness(blocked, observedAt), blocked);
  });

  it("reports the time left before staleness, or null when there is none to wait for", () => {
    const state = fresh();
    assert.equal(msUntilStale(state, new Date(observedAt.getTime() + 10_000)), 20_000);
    assert.equal(msUntilStale(state, new Date(observedAt.getTime() + 40_000)), 0);
    assert.equal(msUntilStale({ kind: "loading" }, observedAt), null);
  });

  it("revalidates only while visible, when stale or past the interval, and never twice at once", () => {
    const state = fresh();
    const at = (ms: number) => new Date(observedAt.getTime() + ms);
    const base = { state, lastAttemptAt: observedAt.getTime(), visible: true, inFlight: false };
    assert.equal(shouldRevalidate({ ...base, now: at(10_000) }), false, "fresh and recent");
    assert.equal(shouldRevalidate({ ...base, now: at(30_001) }), true, "stale");
    assert.equal(shouldRevalidate({ ...base, now: at(30_001), visible: false }), false, "hidden tab");
    assert.equal(shouldRevalidate({ ...base, now: at(30_001), inFlight: true }), false, "already reading");
    const longLived = surfaceStateFromPayload<string[]>(
      okEnvelope(["w"], makeThreadsMeta({ adapter: "daemon", sourceCursor: "c", verified: true, observedAt, ttlMs: 10 * 60_000 })),
      observedAt,
    );
    assert.equal(shouldRevalidate({ ...base, state: longLived, now: at(REVALIDATE_INTERVAL_MS) }), true, "interval");
    assert.equal(shouldRevalidate({ ...base, state: { kind: "loading" }, now: at(REVALIDATE_INTERVAL_MS) }), false, "a first read is not a revalidation");
    const alreadyStale = surfaceStateFromPayload<string[]>(
      okEnvelope(["w"], makeThreadsMeta({ adapter: "daemon", sourceCursor: "c", verified: true, observedAt, ttlMs: 0 })),
      observedAt,
    );
    assert.equal(
      shouldRevalidate({ ...base, state: alreadyStale, now: at(1_000), lastAttemptAt: observedAt.getTime() }),
      false,
      "a source that answers stale is not re-read in a tight loop",
    );
    assert.equal(shouldRevalidate({ ...base, state: alreadyStale, now: at(5_000) }), true);
  });
});

describe("Weaves URL state — selection, scope and view survive a reload (#6746)", () => {
  const empty = { selection: null, thread: null, scope: { query: "", status: null }, view: "map" } as const;

  it("round-trips a weave, its open thread, the scope and the list view", () => {
    const state = {
      selection: { kind: "weave", id: "w nova/1" },
      thread: "memory-binding",
      scope: { query: "MEMORY", status: "attention" },
      view: "list",
    } as const;
    const query = weavesQuery(state);
    assert.equal(query, "?weave=w+nova%2F1&thread=memory-binding&q=MEMORY&status=attention&view=list");
    assert.deepEqual(parseWeavesQuery(query), state);
  });

  it("round-trips a Repair view for an unreadable familiar", () => {
    const state = { ...empty, selection: { kind: "ward", familiarId: "charm" } } as const;
    assert.equal(weavesQuery(state), "?ward=charm");
    assert.deepEqual(parseWeavesQuery("?ward=charm"), state);
  });

  it("writes nothing for the default state", () => {
    assert.equal(weavesQuery(empty), "");
    assert.deepEqual(parseWeavesQuery(""), empty);
  });

  it("drops what it cannot honour instead of guessing", () => {
    // a weave wins over a ward; a thread needs a weave; unknown status and view are ignored
    assert.deepEqual(parseWeavesQuery("?weave=w-1&ward=charm"), { ...empty, selection: { kind: "weave", id: "w-1" } });
    assert.deepEqual(parseWeavesQuery("?ward=charm&thread=t-1"), { ...empty, selection: { kind: "ward", familiarId: "charm" } });
    assert.deepEqual(parseWeavesQuery("?status=healthyish&view=grid&weave="), empty);
    assert.deepEqual(parseWeavesQuery("?status=blocked").scope.status, "blocked");
  });

  it("builds a sanitized return link from a carried weaves query", () => {
    assert.equal(weavesHrefFrom("?weave=w-1&thread=t-1&evil=1"), "/weaves?weave=w-1&thread=t-1");
    assert.equal(weavesHrefFrom(null), "/weaves");
    assert.equal(weavesHrefFrom("https://elsewhere.example/?weave=w-1"), "/weaves");
  });
});

describe("client bundle boundary", () => {
  it("bundles the weave rail for browsers without Node built-ins", async () => {
    await build({
      entryPoints: [fileURLToPath(new URL("./weave-rail.ts", import.meta.url))],
      bundle: true,
      platform: "browser",
      format: "esm",
      write: false,
      logLevel: "silent",
    });
  });
});

describe("rail triage — search, one severity order, tallies that scope (#6748)", () => {
  const summary = (familiarId: string, coherence: WeaveSummary["coherence"], extra: Partial<WeaveSummary> = {}): WeaveSummary => ({
    id: `w-${familiarId}`,
    familiarId,
    threadCount: 1,
    tensionRollup: UNKNOWN,
    coherence,
    degradedSurfaces: [],
    weaveHash: "ab12cd34",
    ...extra,
  });
  const ward = (familiarId: string): DegradedFamiliarView => ({
    kind: "degraded-familiar",
    familiarId,
    reason: "ward-config-unparseable",
    error: "retired [protected].invariants remnant",
  });
  const scope = (query: string) => ({ ...ALL_WEAVES_SCOPE, query });

  it("search matches familiar, hash prefix, surfaces, degraded surfaces and writers", () => {
    const nova = summary("nova", "degraded", {
      degradedSurfaces: ["MEMORY.md"],
      surfaces: ["MEMORY.md", "journal/2026-12.md"],
      writers: ["familiar:nova", "operator:val"],
    });
    assert.ok(matchesScope(nova, scope("nova")));
    assert.ok(matchesScope(nova, scope("AB12")), "hash prefix, any case");
    assert.ok(matchesScope(nova, scope("memory.md")), "a surface");
    assert.ok(matchesScope(nova, scope("journal/")), "part of a path");
    assert.ok(matchesScope(nova, scope("operator")), "a writer");
    assert.ok(!matchesScope(nova, scope("cd34")), "the hash matches from its start only");
    assert.ok(!matchesScope(nova, scope("AGENTS.md")));
    // a summary from an older adapter without the index still searches what it has
    const bare = summary("sage", "degraded", { degradedSurfaces: ["SOUL.md"] });
    assert.ok(matchesScope(bare, scope("soul")), "degraded surfaces alone are searchable");
  });

  it("a row found by what it binds says what matched", () => {
    const nova = summary("nova", "degraded", { surfaces: ["MEMORY.md"], writers: ["operator:val"] });
    assert.equal(searchMatchHint(nova, "memory"), "binds MEMORY.md");
    assert.equal(searchMatchHint(nova, "operator"), "written by operator:val");
    assert.equal(searchMatchHint(nova, "nov"), null, "a name match needs no hint");
    assert.equal(searchMatchHint(nova, ""), null);
    assert.equal(searchMatchHint(ward("charm"), "retired"), null);
  });

  it("search on an unreadable familiar matches its id and its cause, never invented threads", () => {
    assert.ok(matchesScope(ward("charm"), scope("charm")));
    assert.ok(matchesScope(ward("charm"), scope("retired format")), "the cause title");
    assert.ok(!matchesScope(ward("charm"), scope("MEMORY.md")), "R12: no threads to match");
  });

  it("ranks unreadable familiars, then broken, unknown, degraded and coherent weaves", () => {
    const ranked = rankRailEntries([
      summary("amy", "coherent"),
      summary("bo", "degraded"),
      ward("zed"),
      summary("cy", "unknown"),
      summary("di", "broken"),
      ward("abe"),
    ]);
    assert.deepEqual(
      ranked.map((e) => e.familiarId),
      ["abe", "zed", "di", "cy", "bo", "amy"],
    );
  });

  it("each actionable tally maps to the status scope that lists exactly its rows", () => {
    const entries = [summary("amy", "coherent"), summary("bo", "degraded"), summary("cy", "unknown"), ward("zed")];
    const tallies = weaveTallies(entries, 3);
    for (const tally of tallies) {
      const next = scopeForTally(tally.key);
      if (tally.key === "pending") {
        assert.equal(next, null, "pending opens the proposal queue, not a rail scope");
        continue;
      }
      assert.ok(next, tally.key);
      // a tally clears search, or its count would not match the list
      assert.equal(next.query, "");
      assert.equal(entries.filter((e) => matchesScope(e, next)).length, tally.value, tally.key);
    }
    assert.equal(scopeForTally("clear")?.status, null, "all clear shows everything");
  });
});

describe("plain language — short consequences, a separate next step, a glossary (#6749)", () => {
  const INTERNAL = /\b(predicate|tension|severance|ceremony|strands? of commitment|cursor)\b/i;
  const words = (text: string) => text.trim().split(/\s+/).length;
  const tensions: TensionView[] = [HOLDS, FRAYED, SNAPPED, UNKNOWN, { state: "stale", lastKnown: HOLDS, observedAt: "2026-07-15T09:00:00Z" }];

  it("every pill explains itself in at most 20 words without internal vocabulary", () => {
    const pills = [
      ...tensions.map(pillForTension),
      ...(["coherent", "degraded", "broken", "unknown"] as const).map(pillForCoherence),
    ];
    for (const pill of pills) {
      assert.ok(words(pill.detail) <= 20, `${pill.label}: ${pill.detail}`);
      assert.doesNotMatch(pill.detail, INTERNAL, pill.label);
    }
  });

  const weave = (coherence: WeaveDetail["coherence"], degradedSurfaces: string[] = []): WeaveDetail => ({
    id: "w-1", familiarId: "nova", threadCount: 4, tensionRollup: HOLDS, coherence, degradedSurfaces,
    weaveHash: "ab", threads: [], patternDescriptor: null, covenRef: null,
  });

  it("weave verdicts split the consequence from the next step", () => {
    for (const coherence of ["coherent", "degraded", "broken", "unknown"] as const) {
      const verdict = weaveVerdict(weave(coherence, coherence === "degraded" ? ["MEMORY.md"] : []));
      assert.ok(words(verdict.consequence) <= 24, `${coherence}: ${verdict.consequence}`);
      assert.doesNotMatch(verdict.consequence, INTERNAL, coherence);
      if (coherence === "coherent") assert.equal(verdict.next, null, "nothing to do is not a step");
      else {
        assert.ok(verdict.next && words(verdict.next) <= 16, `${coherence}: ${verdict.next}`);
        assert.doesNotMatch(verdict.next ?? "", INTERNAL, coherence);
      }
    }
    const degraded = weaveVerdict(weave("degraded", ["MEMORY.md"]));
    assert.match(degraded.consequence, /MEMORY\.md is read-only/);
    assert.match(degraded.consequence, /3 of 4 threads still hold/);
    assert.match(weaveVerdict(weave("degraded", ["A.md", "B.md"])).consequence, /A\.md and B\.md are read-only/);
    // R1: unknown never reads healthy
    assert.match(weaveVerdict(weave("unknown")).consequence, /can.t verify/i);
  });

  const thread = (tension: TensionView) => ({
    id: "t-1", weaveId: "w-1", surface: "MEMORY.md", writer: "familiar:nova", tension,
    holdsUnder: [], requiredStrands: {}, strandCount: 1, createdAt: null,
  });

  it("thread verdicts name the surface, say what happens to writes, then the next step", () => {
    const frayed = threadVerdict(thread(FRAYED));
    assert.match(frayed.consequence, /Writes to MEMORY\.md wait for your approval/);
    assert.ok(frayed.next);
    assert.match(threadVerdict(thread(SNAPPED)).consequence, /MEMORY\.md is read-only/);
    const blocked = threadVerdict(thread(UNKNOWN));
    assert.equal(blocked.tone, "blocked", "R1: unknown renders blocked");
    assert.match(blocked.consequence, /no write through it counts as authorized/);
    const holds = threadVerdict(thread(HOLDS));
    assert.equal(holds.tone, "holds");
    assert.equal(holds.next, null);
    for (const tension of tensions) {
      const verdict = threadVerdict(thread(tension));
      assert.doesNotMatch(`${verdict.consequence} ${verdict.next ?? ""}`, INTERNAL, tension.state);
    }
  });

  it("the glossary defines each term the page still shows", () => {
    const terms = WEAVES_GLOSSARY.map((entry) => entry.term);
    for (const term of ["Weave", "Thread", "Strand", "Holds", "Frayed", "Snapped", "Blocked", "Proposal", "Trace to source"]) {
      assert.ok(terms.includes(term), term);
    }
    for (const entry of WEAVES_GLOSSARY) assert.ok(words(entry.meaning) <= 28, `${entry.term}: ${entry.meaning}`);
  });
});

describe("batched weave audit — one read, each thread judged on its own (#6750)", () => {
  const verified = meta();
  const rows = (ids: number[]) => ids.map((id) => ({ id }) as unknown as AuditEntryView);
  const ok = (data: unknown) => okEnvelope(data, verified);

  it("keeps a blocked lineage blocked beside a verified one", () => {
    const batch = ok({
      threads: {
        a: ok(rows([2, 1])),
        b: blockedEnvelope("no-audit-store", { ...verified, verified: false }),
        c: ok([]),
      },
    });
    const states = auditStatesFromBatch(batch, ["a", "b", "c", "d"], FRESH);
    assert.equal(states.get("a")?.kind, "ready");
    assert.equal(states.get("b")?.kind, "blocked");
    const b = states.get("b");
    assert.equal(b?.kind === "blocked" ? b.why : null, "no-audit-store");
    const c = states.get("c");
    assert.ok(c?.kind === "ready" && c.data.length === 0, "an empty lineage is a verified empty");
    assert.equal(states.get("d")?.kind, "blocked", "a thread the batch omits is blocked, not empty");
  });

  it("a blocked batch blocks every thread with its reason", () => {
    const states = auditStatesFromBatch(blockedEnvelope("daemon-unreachable", verified), ["a", "b"], FRESH);
    for (const id of ["a", "b"]) {
      const state = states.get(id);
      assert.equal(state?.kind, "blocked");
      assert.equal(state?.kind === "blocked" ? state.why : null, "daemon-unreachable");
    }
    assert.equal(auditStatesFromBatch({ nonsense: true }, ["a"], FRESH).get("a")?.kind, "blocked", "R8: no envelope, blocked");
  });
});

describe("Weaves follows the global familiar selection", () => {
  const summary = (familiarId: string, coherence: WeaveSummary["coherence"]): WeaveSummary => ({
    id: `w-${familiarId}`,
    familiarId,
    threadCount: 1,
    tensionRollup: UNKNOWN,
    coherence,
    degradedSurfaces: [],
    weaveHash: "ab12cd34",
  });
  const ward = (familiarId: string): DegradedFamiliarView => ({
    kind: "degraded-familiar",
    familiarId,
    reason: "ward-config-unparseable",
    error: "retired [protected].invariants remnant",
  });
  const entries = [summary("amy", "coherent"), summary("bo", "degraded"), ward("zed")];

  it("an empty selection is all familiars", () => {
    assert.equal(entries.filter((e) => inFamiliarScope(e, [])).length, entries.length);
    assert.equal(familiarScopeLabel([]), "All familiars");
  });

  it("a selection keeps only its familiars, unreadable ones included", () => {
    assert.deepEqual(entries.filter((e) => inFamiliarScope(e, ["bo", "zed"])).map((e) => e.familiarId), ["bo", "zed"]);
    assert.equal(familiarScopeLabel(["bo"]), "bo");
    assert.equal(familiarScopeLabel(["bo", "zed"]), "bo and zed");
    assert.equal(familiarScopeLabel(["amy", "bo", "zed"]), "3 familiars");
  });

  it("an old ?familiar= link is ignored, not applied as a hidden filter", () => {
    assert.deepEqual(parseWeavesQuery("?familiar=nova").scope, { query: "", status: null });
  });
});
