import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBipartiteWeaveMap, middleEllipsis, toneForTension, weaveMapLayout, weaveMapRows, MAP_CHAR_PX, MAP_HEADER_CHAR_PX, WRITER_LANE } from "./weave-map.ts";
import type { AuditEntryView, ProposalView, ThreadView } from "./threads-read.ts";

function thread(id: string, surface: string, writer = "familiar:sage", state: "holds" | "frayed" | "snapped" | "unknown" = "holds"): ThreadView {
  const tension =
    state === "holds"
      ? { state: "holds" as const }
      : state === "frayed"
        ? { state: "frayed" as const, strand: null, channel: null, reason: { kind: "other" as const }, detectedAt: null }
        : state === "snapped"
          ? { state: "snapped" as const, channel: null, reason: { kind: "other" as const }, at: null }
          : { state: "unknown" as const, why: "daemon-unreachable" as const };
  return {
    id,
    weaveId: "w1",
    surface,
    writer,
    tension,
    holdsUnder: [],
    requiredStrands: {},
    strandCount: 0,
    createdAt: null,
  };
}

function auditRow(threadId: string | null, filesTouched: string[], id = 1): AuditEntryView {
  return {
    id,
    eventType: "proposal_approved",
    proposalId: null,
    familiarId: "sage",
    wardVersion: null,
    wardHash: "00",
    tier: null,
    decision: "permit",
    approver: null,
    diffHash: null,
    filesTouched,
    channel: "mutation",
    threadId,
    submittedAt: "2026-07-15T08:00:00Z",
    decidedAt: "2026-07-15T08:00:01Z",
    recordedAt: "2026-07-15T08:00:02Z",
  };
}

function proposal(threadId: string, surfaces: string[], parse: "ok" | "corrupt" = "ok"): ProposalView {
  return {
    file: "p.json",
    parse,
    payload:
      parse === "ok"
        ? {
            id: "p1",
            familiarId: "sage",
            writer: "familiar:sage",
            channel: "mutation",
            threadId,
            fray: { state: "holds" },
            edits: surfaces.map((surface) => ({ surface, contents: { encoding: "utf8" as const, data: "x" } })),
            stagedAt: null,
          }
        : null,
  };
}

describe("toneForTension", () => {
  it("maps the three crate states and fails closed on the UI-only ones", () => {
    assert.equal(toneForTension({ state: "holds" }), "holds");
    assert.equal(toneForTension({ state: "unknown", why: "daemon-unreachable" }), "blocked");
    assert.equal(toneForTension({ state: "stale", lastKnown: null, observedAt: "2026-07-15T08:00:00Z" }), "blocked");
  });
});

describe("buildBipartiteWeaveMap", () => {
  it("deduplicates the writer lane but keeps one surface row per thread", () => {
    const map = buildBipartiteWeaveMap({
      threads: [
        thread("t1", "SOUL.md", "familiar:sage"),
        thread("t2", "IDENTITY.md", "familiar:sage"),
        thread("t3", "ward.toml", "daemon:ward"),
      ],
      proposals: [],
    });
    assert.deepEqual(map.writers, ["familiar:sage", "daemon:ward"]);
    assert.equal(map.surfaces.length, 3, "one right-lane row per thread, never deduped");
    assert.deepEqual(
      map.links.map((l) => l.writerIndex),
      [0, 0, 1],
      "both sage threads point at the same writer node",
    );
    assert.deepEqual(map.links.map((l) => l.surfaceIndex), [0, 1, 2]);
  });

  it("marks only threads the queue actually staged a write for", () => {
    const map = buildBipartiteWeaveMap({
      threads: [thread("t1", "SOUL.md"), thread("t2", "IDENTITY.md")],
      proposals: [proposal("t1", ["SOUL.md"])],
    });
    assert.deepEqual(map.links.map((l) => l.pending), [true, false]);
  });

  it("ignores a corrupt staged file — it can never claim a pending edge", () => {
    const map = buildBipartiteWeaveMap({
      threads: [thread("t1", "SOUL.md")],
      proposals: [proposal("t1", ["SOUL.md"], "corrupt")],
    });
    assert.equal(map.links[0].pending, false);
  });

  it("carries the thread tension through to both the edge and its surface", () => {
    const map = buildBipartiteWeaveMap({
      threads: [thread("t1", "SOUL.md", "familiar:sage", "snapped")],
      proposals: [],
    });
    assert.equal(map.links[0].tone, "snapped");
    assert.equal(map.surfaces[0].tone, "snapped");
  });
});

describe("weaveMapRows", () => {
  it("claims audited only for a thread the audit rows attribute", () => {
    const rows = weaveMapRows({
      threads: [thread("t1", "SOUL.md"), thread("t2", "IDENTITY.md")],
      audit: [auditRow("t1", ["SOUL.md"])],
      proposals: [],
    });
    assert.match(rows[0].evidence, /audited/);
    assert.doesNotMatch(rows[1].evidence, /audited/);
  });

  it("does not attribute an audit row that carries no thread id", () => {
    const rows = weaveMapRows({
      threads: [thread("t1", "SOUL.md")],
      audit: [auditRow(null, ["SOUL.md"])],
      proposals: [],
    });
    assert.doesNotMatch(rows[0].evidence, /audited/, "unattributable rows are skipped, never guessed");
  });

  it("names the staged proposal and keeps the surface → writer referent", () => {
    const rows = weaveMapRows({
      threads: [thread("t1", "SOUL.md", "familiar:sage")],
      audit: [],
      proposals: [proposal("t1", ["SOUL.md"])],
    });
    assert.equal(rows[0].label, "SOUL.md → familiar:sage");
    assert.match(rows[0].evidence, /1 staged proposal/);
  });

  it("emits one row per thread so the List view is never a reduced set", () => {
    const threads = [thread("t1", "a"), thread("t2", "b"), thread("t3", "c")];
    assert.equal(weaveMapRows({ threads, audit: [], proposals: [] }).length, threads.length);
  });
});

describe("map geometry — labels fit, lanes follow the container (#6747)", () => {
  it("middle-ellipsis keeps both ends of a long path", () => {
    assert.equal(middleEllipsis("MEMORY.md", 20), "MEMORY.md");
    const cut = middleEllipsis("skills/research-notes-and-long-surface-name.md", 24);
    assert.equal(cut.length, 24);
    assert.ok(cut.startsWith("skills/"), cut);
    assert.ok(cut.endsWith("surface-name.md"), cut);
    assert.ok(cut.includes("…"));
    assert.equal(middleEllipsis("abcdef", 1), "…");
  });

  it("sizes each lane to its labels and keeps every label inside the view", () => {
    const writers = ["nova", "sage"];
    const surfaces = ["MEMORY.md", "AGENTS.md", "journal/2026-12.md", "skills/research-notes-and-long-surface-name.md"];
    for (const width of [320, 560, 720, 1100]) {
      const layout = weaveMapLayout({ width, writers, surfaces });
      assert.equal(layout.width, width);
      assert.ok(layout.laneLeft > 0 && layout.laneLeft < layout.laneRight, `lanes ordered at ${width}`);
      assert.ok(layout.laneRight - layout.laneLeft >= 72, `room for edges at ${width}`);
      // the widest surface label, as drawn, ends inside the view
      const drawn = Math.max(...surfaces.map((s) => middleEllipsis(s, layout.surfaceLabelChars).length));
      assert.ok(layout.laneRight + 14 + drawn * MAP_CHAR_PX <= width + 0.5, `surface labels fit at ${width}`);
      // and so do the lane headers
      assert.ok(layout.laneRight + 14 + layout.surfaceLane.length * MAP_HEADER_CHAR_PX <= width + 0.5, `surface header fits at ${width}`);
      assert.ok(layout.laneLeft - WRITER_LANE.length * MAP_HEADER_CHAR_PX >= -0.5, `writer header fits at ${width}`);
      const writerDrawn = Math.max(...writers.map((w) => middleEllipsis(w, layout.writerLabelChars).length));
      assert.ok(layout.laneLeft - 12 - writerDrawn * MAP_CHAR_PX >= -0.5, `writer labels fit at ${width}`);
    }
    // short labels still leave room for the full header
    const short = weaveMapLayout({ width: 560, writers: ["nova"], surfaces: ["MEMORY.md"] });
    assert.equal(short.surfaceLane, "PROTECTED SURFACES");
    assert.ok(short.laneRight + 14 + short.surfaceLane.length * MAP_HEADER_CHAR_PX <= 560);
    // a wide container shows the long path whole
    const wide = weaveMapLayout({ width: 1100, writers, surfaces });
    assert.equal(middleEllipsis(surfaces[3], wide.surfaceLabelChars), surfaces[3]);
  });

  it("puts lane headers above the rows and spaces rows evenly", () => {
    for (const count of [1, 2, 12]) {
      const surfaces = Array.from({ length: count }, (_, i) => `s${i}.md`);
      const layout = weaveMapLayout({ width: 720, writers: ["nova"], surfaces });
      assert.equal(layout.surfaceY.length, count);
      assert.ok(layout.headerY < layout.surfaceY[0] - 10, "header clears the first row");
      assert.ok(layout.surfaceY[count - 1] < layout.height, "last row inside the view");
      for (let i = 1; i < count; i += 1) assert.equal(layout.surfaceY[i] - layout.surfaceY[i - 1], layout.rowHeight);
      // a single writer sits level with the middle of the surface band
      const mid = (layout.surfaceY[0] + layout.surfaceY[count - 1]) / 2;
      assert.equal(layout.writerY[0], mid);
    }
  });
});
