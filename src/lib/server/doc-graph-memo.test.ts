// #5682: an unchanged Grimoire corpus reuses its last graph.
import assert from "node:assert/strict";
import test from "node:test";
import { createDocGraphMemo } from "./doc-graph-memo.ts";
import type { GraphSourceDoc } from "../grimoire-graph.ts";
import type { WikiDocIndex } from "../wiki-link-resolve.ts";

/** The memo's inputs, with lists a test can edit in place. */
type Corpus = {
  docs: (GraphSourceDoc & { tags?: string[] })[];
  index: { [K in keyof WikiDocIndex]: WikiDocIndex[K][number][] };
};

function corpus(): Corpus {
  return {
    docs: [
      { ref: { kind: "knowledge", id: "k1", collection: "notes" }, title: "Plan", markdown: "see [[2026-09-01]]", tags: ["a"] },
      { ref: { kind: "memory", path: "/m/one.md" }, title: "one", markdown: "memory body" },
      { ref: { kind: "journal", date: "2026-09-01" }, title: "2026-09-01", markdown: "reflection" },
    ],
    index: {
      knowledge: [{ id: "k1", collection: "notes", title: "Plan" }],
      memory: [{ path: "/m/one.md" }, { path: "/m/unscanned.md" }],
      journal: [{ date: "2026-09-01" }],
    },
  };
}

function counting() {
  let builds = 0;
  const memo = createDocGraphMemo(() => ({
    nodes: [{ id: `n${++builds}`, ref: null, kind: "tag", title: "#n", degree: 0, scanned: false }],
    edges: [],
  }), 2);
  return { memo, builds: () => builds };
}

test("equal inputs rebuilt as fresh objects reuse the graph", () => {
  const { memo, builds } = counting();
  const a = corpus();
  const first = memo.build("", a.docs, a.index);
  const b = corpus();
  assert.equal(memo.build("", b.docs, b.index), first);
  assert.equal(builds(), 1);
});

const changes: Record<string, (c: Corpus) => void> = {
  "a doc body": (c) => { c.docs[1].markdown = "edited"; },
  "a doc title": (c) => { c.docs[0].title = "Renamed"; },
  "a tag": (c) => { c.docs[0].tags = ["a", "b"]; },
  "a ref": (c) => { c.docs[1].ref = { kind: "memory", path: "/m/two.md" }; },
  "a knowledge collection": (c) => { c.docs[0].ref = { kind: "knowledge", id: "k1" }; },
  "an added doc": (c) => { c.docs.push({ ref: { kind: "journal", date: "2026-09-02" }, title: "2026-09-02", markdown: "" }); },
  "an unscanned file in the index": (c) => { c.index.memory.push({ path: "/m/new.md" }); },
  "a knowledge title in the index": (c) => { c.index.knowledge[0].title = "Other"; },
  "a journal day in the index": (c) => { c.index.journal.push({ date: "2026-09-02" }); },
  // Journal entries are per familiar: the familiar is part of a journal doc's
  // identity, and the owner feeds journal scoping.
  "a journal entry's familiar": (c) => { c.docs[2].ref = { kind: "journal", date: "2026-09-01", familiar: "astra" }; },
  "a doc owner": (c) => { c.docs[2].owner = "nova"; },
  "a journal familiar in the index": (c) => { c.index.journal[0] = { date: "2026-09-01", familiar: "astra" }; },
};
for (const [label, change] of Object.entries(changes)) {
  test(`${label} rebuilds`, () => {
    const { memo, builds } = counting();
    const a = corpus();
    const first = memo.build("", a.docs, a.index);
    const b = corpus();
    change(b);
    assert.notEqual(memo.build("", b.docs, b.index), first);
    assert.equal(builds(), 2);
  });
}

test("inputs edited in place after a build still rebuild", () => {
  const { memo, builds } = counting();
  const c = corpus();
  const first = memo.build("", c.docs, c.index);
  c.docs[1].markdown = "edited in place";
  assert.notEqual(memo.build("", c.docs, c.index), first, "a mutated doc rebuilds");
  const second = memo.build("", c.docs, c.index);
  c.docs[0].tags!.push("b");
  assert.notEqual(memo.build("", c.docs, c.index), second, "a mutated tag list rebuilds");
  const third = memo.build("", c.docs, c.index);
  c.index.memory.push({ path: "/m/new.md" });
  assert.notEqual(memo.build("", c.docs, c.index), third, "a mutated index rebuilds");
  const fourth = memo.build("", c.docs, c.index);
  const { ref } = c.docs[1];
  assert.ok(ref.kind === "memory");
  ref.path = "/m/moved.md";
  assert.notEqual(memo.build("", c.docs, c.index), fourth, "a mutated ref rebuilds");
  assert.equal(builds(), 5);
});

test("each scope keeps its own graph, bounded to the newest scopes", () => {
  const { memo, builds } = counting();
  const c = corpus();
  const all = memo.build("", c.docs, c.index);
  const scoped = memo.build("nova", c.docs, c.index);
  assert.notEqual(all, scoped);
  assert.equal(memo.build("", c.docs, c.index), all, "switching back reuses the unscoped graph");
  assert.equal(builds(), 2);
  memo.build("sage", c.docs, c.index); // evicts "nova", the least recently used
  assert.equal(memo.build("", c.docs, c.index), all);
  memo.build("nova", c.docs, c.index);
  assert.equal(builds(), 4, "an evicted scope rebuilds");
});
