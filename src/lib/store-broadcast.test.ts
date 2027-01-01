import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createStoreBroadcast } from "./store-broadcast.ts";

const realChannel = globalThis.BroadcastChannel;
let open: FakeChannel[] = [];

class FakeChannel {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  name: string;
  constructor(name: string) {
    this.name = name;
    open.push(this);
  }
  postMessage(data: unknown) {
    for (const other of open) if (other !== this && other.name === this.name) other.onmessage?.({ data });
  }
}

beforeEach(() => {
  open = [];
  Object.assign(globalThis, { BroadcastChannel: FakeChannel });
});
afterEach(() => { Object.assign(globalThis, { BroadcastChannel: realChannel }); });

test("a change reaches other windows with the same store, not its sender or other stores", () => {
  const heard: string[] = [];
  const store = (name: string, label: string) =>
    createStoreBroadcast<string>(name, (message) => heard.push(`${label}: ${message}`));
  const here = store("profile", "here");
  const there = store("profile", "there");
  const images = store("images", "images");
  there.listen();
  images.listen();

  here.send("renamed");
  assert.deepEqual(heard, ["there: renamed"]);
});

test("a store opens one channel, and only once it is used", () => {
  const store = createStoreBroadcast<string>("profile", () => {});
  assert.equal(open.length, 0);
  store.send("first");
  store.listen();
  store.send("second");
  assert.equal(open.length, 1);
});

test("a browser without channels keeps working in its own window", () => {
  Object.assign(globalThis, { BroadcastChannel: undefined });
  const store = createStoreBroadcast<string>("profile", () => assert.fail("nothing to hear"));
  store.listen();
  assert.doesNotThrow(() => store.send("renamed"));
});
