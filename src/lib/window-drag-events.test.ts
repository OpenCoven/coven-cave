import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";

import { testWindow } from "../../tests/fixtures/memory-storage.ts";
import { windowDragEvents } from "./window-drag-events.ts";

const pages = windowDragEvents<{ id: string }>("test:page-start", "test:page-end");
const chats = windowDragEvents<{ id: string }>("test:chat-start", "test:chat-end");

beforeEach(() => {
  const target = new EventTarget();
  globalThis.window = testWindow({
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "window");
});

function record(channel: typeof pages) {
  const seen: string[] = [];
  const stop = channel.listen((detail) => seen.push(`start ${detail?.id}`), () => seen.push("end"));
  return { seen, stop };
}

test("a panel hears what is being dragged, then that the drag ended", () => {
  const { seen } = record(pages);
  pages.start({ id: "board" });
  pages.end();
  assert.deepEqual(seen, ["start board", "end"]);
});

test("one kind of drag does not wake the panels waiting for another", () => {
  const { seen } = record(pages);
  chats.start({ id: "chat-1" });
  chats.end();
  assert.deepEqual(seen, []);
});

test("a panel that stopped listening hears neither the start nor the end", () => {
  const gone = record(pages);
  const still = record(pages);
  gone.stop();
  pages.start({ id: "board" });
  pages.end();
  assert.deepEqual(gone.seen, []);
  assert.deepEqual(still.seen, ["start board", "end"]);
});
