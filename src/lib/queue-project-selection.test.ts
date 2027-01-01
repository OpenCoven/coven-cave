import assert from "node:assert/strict";
import { after, test } from "node:test";
import { testWindow } from "../../tests/fixtures/memory-storage.ts";
import {
  publishQueueProjectSelection,
  QUEUE_PROJECT_SELECTED_EVENT,
  subscribeToQueueProjectSelection,
  type QueueProjectSelection,
} from "./queue-project-selection.ts";

const realWindow = globalThis.window;
const realChannel = globalThis.BroadcastChannel;
const cave = { id: "cave", name: "Cave", root: "/work/cave" };
const posted: unknown[] = [];
let otherWindows = new EventTarget();

class FakeChannel extends EventTarget {
  constructor() {
    super();
    otherWindows = this;
  }
  postMessage(message: unknown) { posted.push(message); }
}

const page = new EventTarget();
globalThis.window = testWindow({
  addEventListener: page.addEventListener.bind(page),
  removeEventListener: page.removeEventListener.bind(page),
  dispatchEvent: page.dispatchEvent.bind(page),
});
Object.assign(globalThis, { BroadcastChannel: FakeChannel });
after(() => {
  globalThis.window = realWindow;
  Object.assign(globalThis, { BroadcastChannel: realChannel });
});

const fromOtherWindow = (data: unknown) => otherWindows.dispatchEvent(new MessageEvent("message", { data }));

function listen(t: { after: (fn: () => void) => void }) {
  const heard: (QueueProjectSelection | null)[] = [];
  const stop = subscribeToQueueProjectSelection((project) => heard.push(project));
  t.after(stop);
  return { heard, stop };
}

test("choosing a project tells this window once and sends it to the others", (t) => {
  const { heard } = listen(t);
  posted.length = 0;
  publishQueueProjectSelection(cave);
  publishQueueProjectSelection(null);
  assert.deepEqual(heard, [cave, null]);
  assert.deepEqual(posted, [
    { type: "queue-project-selected", project: cave },
    { type: "queue-project-selected", project: null },
  ]);
});

test("a choice made in another window arrives here and is not sent back", (t) => {
  const { heard } = listen(t);
  posted.length = 0;
  fromOtherWindow({ type: "queue-project-selected", project: cave });
  fromOtherWindow({ type: "queue-project-selected", project: null });
  assert.deepEqual(heard, [cave, null]);
  assert.deepEqual(posted, []);
});

test("a damaged message does not clear or change the project", (t) => {
  const { heard } = listen(t);
  for (const data of [
    null,
    "queue-project-selected",
    { type: "something-else", project: cave },
    { type: "queue-project-selected" },
    { type: "queue-project-selected", project: { id: "cave", name: "Cave" } },
  ]) fromOtherWindow(data);
  for (const detail of [undefined, {}, { project: { id: 7, name: "Cave", root: "/" } }]) {
    window.dispatchEvent(new CustomEvent(QUEUE_PROJECT_SELECTED_EVENT, { detail }));
  }
  assert.deepEqual(heard, []);
});

test("a closed queue hears nothing more from any window", (t) => {
  const open = listen(t);
  const closed = listen(t);
  closed.stop();
  publishQueueProjectSelection(cave);
  fromOtherWindow({ type: "queue-project-selected", project: null });
  assert.deepEqual(closed.heard, []);
  assert.deepEqual(open.heard, [cave, null]);
});
