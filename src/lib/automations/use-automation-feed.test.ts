import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { AutomationFeedEvent, AutomationFeedRead, AutomationFeedStream } from "./feed.ts";
import type { AutomationFeedChange } from "./use-automation-feed.ts";
await import("../../../scripts/test-alias-register.mjs");
const { useAutomationFeed } = await import("./use-automation-feed.ts");
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const id = (n: number) => `evt${String(n).padStart(32, "0")}`;
const event = (n: number, topic: AutomationFeedEvent["topic"], label: string): AutomationFeedEvent => ({ id: id(n), sequence: n, recordedAt: `2026-10-18T08:00:0${n}.000Z`, topic, label, detail: "dispatching → failed" });
const available = (events: AutomationFeedEvent[], checkpoint: string): AutomationFeedRead => ({
  kind: "available", readAt: "2026-10-18T08:00:00.000Z", checkpoint, caughtUp: true, events, omitted: 0,
  throughSequence: events.at(-1)?.sequence ?? null,
});

const reply = (read: unknown) => Object.assign(new Response(), { json: async () => read });

function harness(streams: AutomationFeedStream[]) {
  const changes: AutomationFeedChange[] = [];
  let feed!: ReturnType<typeof useAutomationFeed>;
  const handle = { changes, get state() { return feed.state; }, refresh: () => feed.refresh() };
  function Probe({ extra }: { extra: AutomationFeedStream[] }) {
    feed = useAutomationFeed("nightly", extra, (change) => changes.push(change));
    return null;
  }
  return { handle, render: (extra = streams) => createElement(Probe, { extra }) };
}

test("follows the automation stream plus named streams, announcing only new events", async () => {
  const original = globalThis.fetch;
  const requests: string[] = [];
  const answers: AutomationFeedRead[] = [];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    const next = answers.shift() ?? available([], "cp-same");
    return reply(next);
  };
  const { handle, render } = harness([{ kind: "run", id: "run-1" }]);
  let renderer!: ReactTestRenderer;
  try {
    answers.push(available([event(0, "definition", "Definition created")], "cp-a0"), available([event(0, "run", "Run changed")], "cp-r0"));
    await act(async () => { renderer = create(render()); });
    assert.deepEqual(requests, [
      "/api/coven-automations/nightly/feed?stream=automation",
      "/api/coven-automations/nightly/feed?stream=run&streamId=run-1",
    ]);
    assert.deepEqual(handle.changes, [], "the first read is a baseline");
    assert.match(String(handle.state.lastReadAt), /^\d+$/);

    answers.push(available([], "cp-a0"), available([event(1, "run", "Attempt changed")], "cp-r1"));
    await act(async () => { await handle.refresh(); });
    assert.equal(requests[2], "/api/coven-automations/nightly/feed?stream=automation&checkpoint=cp-a0");
    assert.equal(requests[3], "/api/coven-automations/nightly/feed?stream=run&streamId=run-1&checkpoint=cp-r0");
    assert.deepEqual(handle.changes, [{ topics: ["run"], reset: false }]);
    assert.equal(handle.state.lastEvent?.label, "Attempt changed");

    // The same event again is dropped, and announces nothing.
    answers.push(available([], "cp-a0"), available([event(1, "run", "Attempt changed")], "cp-r1"));
    await act(async () => { await handle.refresh(); });
    assert.equal(handle.changes.length, 1);
  } finally { await act(async () => renderer?.unmount()); globalThis.fetch = original; }
});

test("an expired checkpoint resets the stream, asks for a full re-read and starts again from the beginning", async () => {
  const original = globalThis.fetch;
  const requests: string[] = [];
  const answers: AutomationFeedRead[] = [available([event(0, "definition", "Definition created")], "cp-a0"), { kind: "expired" }];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    const next = answers.shift() ?? available([event(0, "definition", "Definition created")], "cp-fresh");
    return reply(next);
  };
  const { handle, render } = harness([]);
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(render()); });
    await act(async () => { await handle.refresh(); });
    assert.deepEqual(handle.changes, [{ topics: ["definition", "occurrence", "run"], reset: true }]);
    assert.equal(handle.state.lastReset?.reason, "expired");
    await act(async () => { await handle.refresh(); });
    assert.equal(requests[2], "/api/coven-automations/nightly/feed?stream=automation", "no checkpoint after the reset");
  } finally { await act(async () => renderer?.unmount()); globalThis.fetch = original; }
});

test("a failed pass marks the feed disconnected and keeps the last checkpoint", async () => {
  const original = globalThis.fetch;
  const requests: string[] = [];
  let fail = false;
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    if (fail) throw new TypeError("network");
    return reply(available([], "cp-a"));
  };
  const { handle, render } = harness([]);
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(render()); });
    fail = true;
    await act(async () => { await handle.refresh(); });
    assert.equal(typeof handle.state.failingSince, "number");
    fail = false;
    await act(async () => { await handle.refresh(); });
    assert.equal(requests.at(-1), "/api/coven-automations/nightly/feed?stream=automation&checkpoint=cp-a");
    assert.equal(handle.state.failingSince, null);
  } finally { await act(async () => renderer?.unmount()); globalThis.fetch = original; }
});

test("unmounting aborts the read in flight", async () => {
  const original = globalThis.fetch;
  const signals: (AbortSignal | null | undefined)[] = [];
  globalThis.fetch = (_url, options) => { signals.push(options?.signal); return new Promise(() => {}); };
  const { render } = harness([]);
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(render()); });
    await act(async () => renderer.unmount());
    assert.equal(signals[0]?.aborted, true);
  } finally { globalThis.fetch = original; }
});

test("a partial pass preserves failures across successful reads and checkpoint resets", async () => {
  const { feedFreshness, feedStreamKey } = await import("./feed.ts");
  const original = globalThis.fetch;
  const answers: AutomationFeedRead[] = [];
  globalThis.fetch = async () => reply(answers.shift());
  const run: AutomationFeedStream = { kind: "run", id: "run-1" };
  const { handle, render } = harness([run]);
  let renderer!: ReactTestRenderer;
  try {
    answers.push(available([], "cp-a0"), available([], "cp-r0"));
    await act(async () => { renderer = create(render()); });
    const lastReadAt = handle.state.lastReadAt;
    const refresh = async (first: AutomationFeedRead, second: AutomationFeedRead) => {
      answers.push(first, second);
      await act(async () => { await handle.refresh(); });
      assert.equal(answers.length, 0);
      return feedFreshness(handle.state, Date.now()).kind;
    };
    assert.equal(await refresh({ kind: "unsupported" }, available([], "cp-r1")), "unsupported");
    assert.equal(handle.state.cursors[feedStreamKey(run)].checkpoint, "cp-r1");
    assert.equal(handle.state.lastReadAt, lastReadAt);
    assert.equal(await refresh({ kind: "unavailable" }, { kind: "expired" }), "disconnected");
    const since = handle.state.failingSince;
    assert.notEqual(since, null);
    assert.equal(handle.state.lastReset?.reason, "expired");
    assert.equal(handle.state.cursors[feedStreamKey(run)], undefined);
    assert.equal(handle.changes.at(-1)?.reset, true);
    assert.equal(await refresh({ kind: "expired" }, { kind: "invalid" }), "disconnected");
    assert.equal(handle.state.failingSince, since);
    assert.equal(handle.state.lastReadAt, lastReadAt);
    assert.equal(await refresh(available([], "cp-a2"), available([], "cp-r2")), "live");
    assert.equal(handle.state.failingSince, null);
    assert.equal(handle.state.unsupported, false);
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    globalThis.fetch = original;
  }
});
