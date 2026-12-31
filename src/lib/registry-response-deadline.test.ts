import assert from "node:assert/strict";
import test from "node:test";
import { readRegistryResponse } from "./registry-response-deadline.ts";

const never = () => new Promise<never>(() => {});

test("a reply in time is decoded", async () => {
  assert.equal(await readRegistryResponse(async () => new Response("1.2.3"), (r) => r.text(), 1_000, "late"), "1.2.3");
});

test("a request that ignores its stop signal still ends at the deadline", async () => {
  let signal: AbortSignal | undefined;
  await assert.rejects(readRegistryResponse((s) => { signal = s; return never(); }, (r) => r.text(), 5, "too slow"), /too slow/);
  assert.equal(signal?.aborted, true);
});

test("a body that never finishes is stopped too", async () => {
  let cancelled = false;
  const body = new ReadableStream({ cancel() { cancelled = true; } });
  await assert.rejects(readRegistryResponse(async () => new Response(body), never, 5, "too slow"), /too slow/);
  assert.equal(cancelled, true, "the connection is let go");
});

test("a failed request keeps its own error", async () => {
  await assert.rejects(readRegistryResponse(async () => { throw new Error("offline"); }, (r) => r.text(), 1_000, "late"), /offline/);
});
