import assert from "node:assert/strict";
import test from "node:test";
import { disconnect, emptyFlow, setNodeParam } from "./flow-doc.ts";
import { parseFlowOpsPayload, type FlowOpsPayload } from "./flow-ops.ts";
import {
  canUndoBatch,
  draftStatus,
  flowBuilderReducer,
  humanEditsSinceSeen,
  initialBuilderState,
  persistBuilderDraft,
  restoreBuilderDraft,
  type FlowBuilderState,
} from "./flow-builder-state.ts";

const NOW = "2026-12-09T00:00:00.000Z";

function payload(ops: unknown[], extra: Record<string, unknown> = {}): FlowOpsPayload {
  const parsed = parseFlowOpsPayload(JSON.stringify({ flow_id: "draft-1", ops, ...extra }));
  assert.ok(parsed.ok);
  return (parsed as { ok: true; payload: FlowOpsPayload }).payload;
}

function start(): FlowBuilderState {
  return initialBuilderState(emptyFlow("draft-1", "Untitled workflow", NOW));
}

const BATCH_ONE = payload([
  { op: "set_trigger", type: "trigger.manual" },
  { op: "add_node", type: "familiar", name: "Summarize", after: "manual" },
], { summary: "Start manually and summarize" });

const BATCH_TWO = payload([{ op: "add_node", type: "human.gate", name: "Approve", after: "Summarize" }]);

test("a familiar batch applies once and becomes one undo entry", () => {
  let state = flowBuilderReducer(start(), { type: "apply-batch", key: "k1", payload: BATCH_ONE });
  assert.equal(state.doc.nodes.length, 2);
  assert.equal(state.revision, 1);
  assert.equal(state.batches.k1.status, "applied");
  assert.equal(state.edits.at(-1)?.label, "Start manually and summarize");

  const again = flowBuilderReducer(state, { type: "apply-batch", key: "k1", payload: BATCH_ONE });
  assert.equal(again, state, "the same key never applies twice");

  state = flowBuilderReducer(state, { type: "undo" });
  assert.equal(state.doc.nodes.length, 0);
  assert.equal(state.batches.k1.undone, true);
  state = flowBuilderReducer(state, { type: "redo" });
  assert.equal(state.doc.nodes.length, 2);
  assert.equal(state.batches.k1.undone, false);
});

test("undo from a chat card only reaches the latest change", () => {
  let state = flowBuilderReducer(start(), { type: "apply-batch", key: "k1", payload: BATCH_ONE });
  state = flowBuilderReducer(state, { type: "apply-batch", key: "k2", payload: BATCH_TWO });
  assert.equal(canUndoBatch(state, "k1"), false);
  assert.equal(flowBuilderReducer(state, { type: "undo-batch", key: "k1" }), state);
  assert.equal(canUndoBatch(state, "k2"), true);
  state = flowBuilderReducer(state, { type: "undo-batch", key: "k2" });
  assert.equal(state.doc.nodes.length, 2);
  assert.equal(canUndoBatch(state, "k1"), true);
});

test("a batch for another draft is recorded but not applied", () => {
  const other = { ...BATCH_ONE, flowId: "draft-9" };
  const state = flowBuilderReducer(start(), { type: "apply-batch", key: "x", payload: other });
  assert.equal(state.doc.nodes.length, 0);
  assert.equal(state.batches.x.status, "not-applied");
  assert.match(state.batches.x.reason ?? "", /different workflow draft/);
});

test("a person's edit after the familiar read the draft is protected", () => {
  let state = flowBuilderReducer(start(), { type: "apply-batch", key: "k1", payload: BATCH_ONE });
  state = flowBuilderReducer(state, { type: "mark-seen" });
  const seen = state.revision;
  state = flowBuilderReducer(state, {
    type: "edit",
    next: setNodeParam(state.doc, "familiar", "prompt", "Mine"),
    label: "Changed prompt on Summarize",
    nodeIds: ["familiar"],
  });
  assert.deepEqual(humanEditsSinceSeen(state).map((edit) => edit.label), ["Changed prompt on Summarize"]);

  const stale = payload([{ op: "update_params", node: "Summarize", params: { prompt: "Theirs" } }], { base_revision: seen });
  state = flowBuilderReducer(state, { type: "apply-batch", key: "k2", payload: stale });
  assert.equal(state.doc.nodes.find((node) => node.id === "familiar")?.params.prompt, "Mine");
  assert.equal(state.batches.k2.status, "not-applied");
  assert.match(state.batches.k2.results[0].reason ?? "", /your edit was kept/);

  const fresh = payload([{ op: "update_params", node: "Summarize", params: { prompt: "Theirs" } }], { base_revision: state.revision });
  state = flowBuilderReducer(state, { type: "apply-batch", key: "k3", payload: fresh });
  assert.equal(state.doc.nodes.find((node) => node.id === "familiar")?.params.prompt, "Theirs");
});

test("disconnected outputs stay protected across undo, redo and a reopened draft", () => {
  let state = flowBuilderReducer(start(), { type: "apply-batch", key: "initial", payload: BATCH_ONE });
  const edge = state.doc.edges[0];
  state = flowBuilderReducer(state, {
    type: "edit", next: disconnect(state.doc, edge.id), label: "Disconnect", nodeIds: [edge.source, edge.target],
  });
  state = flowBuilderReducer(state, { type: "undo" });
  const beforeRedo = state.revision;
  state = flowBuilderReducer(state, { type: "redo" });
  const saved = persistBuilderDraft(state, { familiarId: "nova", sessionId: null, now: NOW });
  const restored = restoreBuilderDraft(saved)!.state;
  const stale = payload([
    { op: "add_node", type: "http", name: "Fetch", after: "manual", ref: "fetch" },
    { op: "connect", from: "manual", to: "Summarize" },
    { op: "add_node", type: "data.output", after: "Summarize" },
  ], { base_revision: beforeRedo });
  const applied = flowBuilderReducer(restored, { type: "apply-batch", key: "stale", payload: stale });
  assert.deepEqual(applied.batches.stale.results.map((item) => item.status), ["rejected", "rejected", "applied"]);
  assert.equal(applied.doc.edges.some((item) => item.source === edge.source), false);
  assert.equal(applied.doc.nodes.some((item) => item.name === "Fetch"), false);
});

test("status moves draft → saved → changed", () => {
  let state = flowBuilderReducer(start(), { type: "apply-batch", key: "k1", payload: BATCH_ONE });
  assert.equal(draftStatus(state), "draft");
  state = flowBuilderReducer(state, { type: "mark-saved", doc: state.doc, at: NOW });
  assert.equal(draftStatus(state), "saved");
  state = flowBuilderReducer(state, { type: "apply-batch", key: "k2", payload: BATCH_TWO });
  assert.equal(draftStatus(state), "changed");
});

test("persisted drafts restore without undo history; malformed ones are refused", () => {
  let state = flowBuilderReducer(start(), { type: "apply-batch", key: "k1", payload: BATCH_ONE });
  state = flowBuilderReducer(state, { type: "mark-seen" });
  const persisted = JSON.parse(JSON.stringify(persistBuilderDraft(state, { familiarId: "nova", sessionId: "s1", now: NOW })));
  const restored = restoreBuilderDraft(persisted);
  assert.ok(restored);
  assert.equal(restored?.familiarId, "nova");
  assert.equal(restored?.sessionId, "s1");
  assert.equal(restored?.state.doc.nodes.length, 2);
  assert.equal(restored?.state.revision, 1);
  assert.equal(restored?.state.past.length, 0);
  assert.equal(restored && canUndoBatch(restored.state, "k1"), false);
  assert.equal(restoreBuilderDraft({ ...persisted, version: 99 }), null);
  assert.equal(restoreBuilderDraft({ ...persisted, doc: { id: 1 } }), null);
  assert.equal(restoreBuilderDraft("nope"), null);
});

test("a stale proposal cannot rename a workflow after a manual rename, undo, redo and reload", () => {
  let state = start();
  state = flowBuilderReducer(state, { type: "edit", next: { ...state.doc, name: "My title" }, label: "Rename", nodeIds: [] });
  state = flowBuilderReducer(state, { type: "undo" });
  const base_revision = state.revision;
  state = flowBuilderReducer(state, { type: "redo" });
  const restored = restoreBuilderDraft(persistBuilderDraft(state, { familiarId: null, sessionId: null, now: NOW }))!;
  const result = flowBuilderReducer(restored.state, { type: "apply-batch", key: "late", payload: payload([
    { op: "set_name", name: "Old title" }, { op: "set_trigger", type: "trigger.manual" },
  ], { base_revision }) });
  assert.equal(result.doc.name, "My title");
  assert.equal(result.doc.nodes.length, 1);
});

test("malformed nodes and mismatched saved ids cannot restore a broken draft", () => {
  const state = flowBuilderReducer(start(), { type: "apply-batch", key: "initial", payload: BATCH_ONE });
  const draft = persistBuilderDraft(state, { familiarId: null, sessionId: null, now: NOW });
  assert.equal(restoreBuilderDraft({ ...draft, doc: { ...draft.doc, nodes: [{ ...state.doc.nodes[0], params: null }] } }), null);
  assert.equal(restoreBuilderDraft({ ...draft, saved: { ...draft.doc, id: "other" } }), null);
});
