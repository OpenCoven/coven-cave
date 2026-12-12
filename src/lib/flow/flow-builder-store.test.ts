import assert from "node:assert/strict";
import test from "node:test";
import { parseFlowOpsPayload, type FlowOpsPayload } from "./flow-ops.ts";
import {
  BUILDER_DRAFT_KEY_PREFIX,
  BUILDER_LAST_DRAFT_KEY,
  discardBuilderDraft,
  newDraftId,
  openBuilderStore,
  type BuilderStorage,
} from "./flow-builder-store.ts";

function memoryStorage(): BuilderStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

function payload(flowId: string, ops: unknown[]): FlowOpsPayload {
  const parsed = parseFlowOpsPayload(JSON.stringify({ flow_id: flowId, ops }));
  assert.ok(parsed.ok);
  return (parsed as { ok: true; payload: FlowOpsPayload }).payload;
}

test("draft ids are slug-safe for the flow store", () => {
  const id = newDraftId(1_700_000_000_000, () => 0.5);
  assert.match(id, /^wf-[a-z0-9]+-[a-z0-9]{4}$/);
});

test("a draft persists, reopens as the last draft, and keeps its batch record", () => {
  const storage = memoryStorage();
  const store = openBuilderStore(storage, { familiarId: "nova" });
  const notified: number[] = [];
  store.subscribe(() => notified.push(store.getState().revision));
  store.applyBatch("k1", payload(store.flowId, [{ op: "set_trigger", type: "trigger.manual" }]));
  store.applyBatch("k1", payload(store.flowId, [{ op: "set_trigger", type: "trigger.manual" }]));
  assert.deepEqual(notified, [1], "a repeated key neither applies nor notifies");
  store.setMeta({ sessionId: "s-1" });
  store.flush();

  assert.equal(storage.data.get(BUILDER_LAST_DRAFT_KEY), store.flowId);
  const reopened = openBuilderStore(storage);
  assert.equal(reopened.flowId, store.flowId);
  assert.equal(reopened.getState().doc.nodes.length, 1);
  assert.equal(reopened.getMeta().sessionId, "s-1");
  assert.equal(reopened.getMeta().familiarId, "nova");
  reopened.applyBatch("k1", payload(store.flowId, [{ op: "set_trigger", type: "trigger.schedule" }]));
  assert.equal(reopened.getState().doc.nodes[0].type, "trigger.manual", "a restored record still blocks re-application");
});

test("contextForSend marks the draft as seen", () => {
  const store = openBuilderStore(memoryStorage());
  store.applyBatch("k1", payload(store.flowId, [{ op: "set_name", name: "Digest" }]));
  const context = store.contextForSend();
  assert.equal(context.name, "Digest");
  assert.equal(context.revision, 1);
  assert.equal(store.getState().seenRevision, 1);
});

test("discarding forgets the local draft; corrupt records start fresh", () => {
  const storage = memoryStorage();
  const store = openBuilderStore(storage);
  store.flush();
  discardBuilderDraft(storage, store.flowId);
  assert.equal(storage.data.has(`${BUILDER_DRAFT_KEY_PREFIX}${store.flowId}`), false);
  assert.equal(storage.data.has(BUILDER_LAST_DRAFT_KEY), false);

  storage.setItem(BUILDER_LAST_DRAFT_KEY, "wf-bad");
  storage.setItem(`${BUILDER_DRAFT_KEY_PREFIX}wf-bad`, "{not json");
  const fresh = openBuilderStore(storage);
  assert.notEqual(fresh.flowId, "wf-bad");
  assert.equal(fresh.getState().doc.nodes.length, 0);
});

test("opening a saved flow keeps pending edits and chat, and refreshes a clean local copy", () => {
  const storage = memoryStorage();
  const local = openBuilderStore(storage, { familiarId: "nova" });
  const saved = local.getState().doc;
  local.dispatch({ type: "mark-saved", doc: saved, at: saved.updatedAt });
  local.setMeta({ sessionId: "thread" });
  local.flush();
  const changed = { ...saved, name: "Remote edit" };
  const clean = openBuilderStore(storage, { savedFlow: changed });
  assert.equal(clean.getState().doc.name, changed.name);
  assert.equal(clean.getMeta().sessionId, "thread");
  local.dispatch({ type: "edit", next: { ...saved, name: "My edit" }, label: "Rename", nodeIds: [] });
  local.flush();
  const dirty = openBuilderStore(storage, { savedFlow: changed });
  assert.equal(dirty.getState().doc.name, "My edit");
  assert.deepEqual(dirty.getMeta(), { familiarId: "nova", sessionId: "thread" });
  assert.equal(openBuilderStore(null, { savedFlow: changed }).getState().doc, changed);
});

test("a late save acknowledges only the submitted revision", () => {
  const store = openBuilderStore(null);
  const { doc, revision } = store.getState();
  store.dispatch({ type: "edit", next: { ...doc, name: "Still editing" }, label: "Rename", nodeIds: [] });
  store.dispatch({ type: "mark-saved", doc, revision, at: doc.updatedAt });
  assert.equal(store.getState().doc.name, "Still editing");
  assert.equal(store.getState().saved, doc);
});

test("closing a stale window cannot overwrite newer edits or revive a discarded draft", () => {
  const storage = memoryStorage();
  const first = openBuilderStore(storage);
  first.flush();
  const second = openBuilderStore(storage);
  second.dispatch({ type: "edit", next: { ...second.getState().doc, name: "Newer" }, label: "Rename", nodeIds: [] });
  second.flush();
  first.flush();
  assert.equal(openBuilderStore(storage).getState().doc.name, "Newer");
  discardBuilderDraft(storage, first.flowId);
  second.flush();
  assert.equal(storage.data.has(BUILDER_DRAFT_KEY_PREFIX + first.flowId), false);
});

test("a save response after leaving cannot select the old workflow again", () => {
  const storage = memoryStorage();
  const old = openBuilderStore(storage);
  old.flush();
  const next = openBuilderStore(storage, { draftId: "missing" });
  next.flush();
  const { doc, revision } = old.getState();
  old.dispatch({ type: "mark-saved", doc, revision, at: doc.updatedAt });
  assert.equal(openBuilderStore(storage).flowId, next.flowId);
  assert.equal(openBuilderStore(storage, { draftId: old.flowId }).getState().saved?.id, old.flowId);
});
