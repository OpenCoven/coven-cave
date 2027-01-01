import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { startOmnigentRunFromBrowser } from "./browser-run.ts";

const answer = (body: BodyInit, status = 200) => {
  const requests: Record<string, unknown>[] = [];
  mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/api/omnigent/sessions");
    assert.equal(init.method, "POST");
    requests.push(JSON.parse(String(init.body)));
    return new Response(body, { status });
  });
  return requests;
};
const started = JSON.stringify({ ok: true, session: { id: "run-1" }, webUrl: "https://fleet.test/run-1" });

afterEach(() => mock.restoreAll());

test("a started run returns its id and page", async () => {
  const requests = answer(started);
  const result = await startOmnigentRunFromBrowser({
    prompt: "Tidy the board", runtimeHost: "omnigent:host-7", familiarId: "nova", boardCardId: "card-1",
  });
  assert.deepEqual(result, { ok: true, sessionId: "run-1", webUrl: "https://fleet.test/run-1" });
  assert.deepEqual(requests, [{
    prompt: "Tidy the board", familiar: "nova", hostId: "host-7", source: "cave-chat", boardCardId: "card-1",
  }]);
});

test("a host that isn't in the fleet is never sent as one", async () => {
  const requests = answer(started);
  await startOmnigentRunFromBrowser({ prompt: "Go", runtimeHost: "ssh:build-box" });
  await startOmnigentRunFromBrowser({ prompt: "Go", runtimeHost: "omnigent: " });
  assert.ok(requests.every((request) => !("hostId" in request)));
});

test("a refusal shows the most specific reason there is", async () => {
  const run = () => startOmnigentRunFromBrowser({ prompt: "Go" });
  answer(JSON.stringify({ ok: false, error: "upstream", detail: "Host is offline" }), 502);
  assert.deepEqual(await run(), { ok: false, error: "Host is offline" });
  answer(JSON.stringify({ ok: false, error: "Fleet is off" }));
  assert.deepEqual(await run(), { ok: false, error: "Fleet is off" });
  answer("<html>Bad gateway</html>", 502);
  assert.deepEqual(await run(), { ok: false, error: "Omnigent run failed (http 502)" });
});

test("a run with no id or page to open is not called started", async () => {
  answer(JSON.stringify({ ok: true, webUrl: "https://fleet.test/" }));
  const noId = await startOmnigentRunFromBrowser({ prompt: "Go" });
  answer(JSON.stringify({ ok: true, session: { id: "run-1" } }));
  const noPage = await startOmnigentRunFromBrowser({ prompt: "Go" });
  assert.equal(noId.ok, false);
  assert.equal(noPage.ok, false);
});

test("a lost connection is reported instead of thrown", async () => {
  mock.method(globalThis, "fetch", async () => { throw new TypeError("Failed to fetch"); });
  assert.deepEqual(await startOmnigentRunFromBrowser({ prompt: "Go" }), { ok: false, error: "Failed to fetch" });
});
