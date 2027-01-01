// #5663: remounting components share familiar-independent JSON.
import assert from "node:assert/strict";
import test from "node:test";
import { clearSharedJsonFetch, fetchUncachedJsonOrNull, sharedJsonFetch, SHARED_JSON_FRESH_MS } from "./shared-json-fetch.ts";

function stub(status = 200, body: { ok: boolean; n?: number } = { ok: true }) {
  const calls: { url: RequestInfo | URL; init: RequestInit | undefined; }[] = [];
  const { promise: gate, resolve: release } = Promise.withResolvers<void>();
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    await gate;
    return Response.json(body, { status });
  };
  return { calls, release };
}

test.beforeEach(() => clearSharedJsonFetch());

test("concurrent and repeat asks share one request while fresh", async () => {
  let now = 0;
  const first = stub(200, { ok: true, n: 1 });
  const a = sharedJsonFetch("/api/roles", { now: () => now });
  const b = sharedJsonFetch("/api/roles", { now: () => now });
  first.release();
  assert.equal(await a, await b);
  now = SHARED_JSON_FRESH_MS - 1;
  assert.equal((await sharedJsonFetch<{ n: number }>("/api/roles", { now: () => now })).data?.n, 1);
  assert.equal(first.calls.length, 1);
  assert.equal(first.calls[0].init!.signal, undefined, "a shared request is never tied to one caller's abort");
});

test("force and expiry ask again; failures are not kept", async () => {
  let now = 0;
  const first = stub(200, { ok: true, n: 1 });
  first.release();
  await sharedJsonFetch("/api/prompts", { now: () => now });
  const forced = stub(200, { ok: true, n: 2 });
  forced.release();
  assert.equal((await sharedJsonFetch<{ n: number }>("/api/prompts", { force: true, now: () => now })).data?.n, 2);
  assert.equal((await sharedJsonFetch<{ n: number }>("/api/prompts", { now: () => now })).data?.n, 2, "the forced answer replaces the kept one");
  now = SHARED_JSON_FRESH_MS;
  const expired = stub(200, { ok: true, n: 3 });
  expired.release();
  assert.equal((await sharedJsonFetch<{ n: number }>("/api/prompts", { now: () => now })).data?.n, 3);
  const failed = stub(500, { ok: false });
  failed.release();
  assert.equal((await sharedJsonFetch("/api/queue/readiness", { now: () => now })).ok, false);
  const retry = stub(200, { ok: true });
  retry.release();
  await sharedJsonFetch("/api/queue/readiness", { now: () => now });
  assert.equal(retry.calls.length, 1, "a failed answer is asked again");
});

test("live reads reach the server each time and resolve failures to null", async (t) => {
  const responses = [Response.json({ revision: 1 }), Response.json({ revision: 2 }),
    new Response("unavailable", { status: 503 }), new Response("invalid JSON")];
  const fetchMock = t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
    assert.deepEqual(init, { cache: "no-store" });
    const next = responses.shift();
    if (!next) throw new Error("transport closed");
    return next;
  });
  const read = () => fetchUncachedJsonOrNull("/api/live");
  assert.deepEqual(await read(), { revision: 1 });
  assert.deepEqual(await read(), { revision: 2 });
  assert.equal(await read(), null);
  assert.equal(await read(), null);
  assert.equal(await read(), null);
  assert.equal(fetchMock.mock.callCount(), 5);
});
