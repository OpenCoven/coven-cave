import assert from "node:assert/strict";
import { test } from "node:test";
import { createXClient } from "./x-client.ts";
import { MAX_X_JSON_BYTES, XApiError } from "../x-api.ts";
const turn = () => new Promise<void>(resolve => setImmediate(resolve));
for (const write of [false, true]) test(`X ${write ? "write" : "read"} timeout leaves an abort-ignoring body without waiting for cancel settlement`, async () => {
  let fire!: () => void, stream!: ReadableStreamDefaultController<Uint8Array>, cancelled = 0, settled = false;
  const body = new ReadableStream<Uint8Array>({ start(c) { stream = c; }, cancel() { cancelled++; return new Promise<void>(() => {}); } });
  const reply = new Response(body, { status: write ? 201 : 200 });
  const client = createXClient({ clientId: "owned-fixture", fetch: async () => reply, setTimeout: callback => { fire = callback; return 1 as unknown as ReturnType<typeof setTimeout>; }, clearTimeout: () => {} });
  const pending = (write ? client.createXPost("synthetic-token", "owned text") : client.fetchXAccount("synthetic-token")).then(value => { settled = true; return { value }; }, error => { settled = true; return { error }; });
  await turn(); fire(); await turn(); const prompt = settled;
  // Rescue the old reader so a red test cannot leave an unresolved fixture.
  if (!cancelled) stream.error(new Error("owned rescue"));
  const result = await pending;
  assert.equal(prompt, true); assert.equal(cancelled, 1); assert.equal(body.locked, false);
  assert.ok("error" in result && result.error instanceof XApiError); assert.equal(result.error.code, write ? "ambiguous-write" : "upstream-unavailable"); assert.equal(result.error.dispatched, write);
});
test("X rejects malformed UTF8 instead of accepting a replacement account name", async () => {
  const prefix = new TextEncoder().encode('{"data":{"id":"1","username":"owned","name":"');
  const suffix = new TextEncoder().encode('"}}');
  const bytes = new Uint8Array([...prefix, 0xff, ...suffix]);
  const client = createXClient({ clientId: "owned-fixture", fetch: async () => new Response(bytes) });
  await assert.rejects(client.fetchXAccount("synthetic-token"), (e: unknown) => e instanceof XApiError && e.code === "invalid-response");
});
for (const status of [200, 429]) test(`X ${status} early refusal cancels its unread response without waiting`, async () => {
  let cancelled = 0;
  const body = new ReadableStream<Uint8Array>({ cancel() { cancelled++; return new Promise<void>(() => {}); } });
  const reply = new Response(body, { status, headers: { "content-length": String(MAX_X_JSON_BYTES + 1) } });
  const client = createXClient({ clientId: "owned-fixture", fetch: async () => reply });
  await assert.rejects(client.fetchXAccount("synthetic-token"), (e: unknown) => e instanceof XApiError && e.code === (status === 200 ? "invalid-response" : "rate-limited"));
  assert.equal(cancelled, 1); assert.equal(body.locked, false);
});

test("X preserves split UTF8 at the exact byte budget and releases the reader", async () => {
  const account = { id: "1", username: "owned", name: "猫" };
  const encoded = new TextEncoder().encode(JSON.stringify({ data: account }));
  const bytes = new Uint8Array(MAX_X_JSON_BYTES); bytes.fill(32); bytes.set(encoded);
  const split = bytes.indexOf(0xe7) + 1;
  const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(bytes.subarray(0, split)); c.enqueue(bytes.subarray(split)); c.close(); } });
  const client = createXClient({ clientId: "owned-fixture", fetch: async () => new Response(body) });
  assert.deepEqual(await client.fetchXAccount("synthetic-token"), account); assert.equal(body.locked, false);
});
test("X body transport failures retain unavailable classification", async () => {
  const body = new ReadableStream<Uint8Array>({ start(c) { c.error(new Error("owned transport failure")); } });
  const client = createXClient({ clientId: "owned-fixture", fetch: async () => new Response(body) });
  await assert.rejects(client.fetchXAccount("synthetic-token"), (e: unknown) => e instanceof XApiError && e.code === "upstream-unavailable"); assert.equal(body.locked, false);
});
test("X accepted malformed UTF8 write remains uncertain and is not retried", async () => {
  let calls = 0;
  const bytes = new Uint8Array([...new TextEncoder().encode('{"data":{"id":"1","text":"'), 0xff, ...new TextEncoder().encode('"}}')]);
  const client = createXClient({ clientId: "owned-fixture", fetch: async () => { calls++; return new Response(bytes, { status: 201 }); } });
  await assert.rejects(client.createXPost("synthetic-token", "owned text"), (e: unknown) => e instanceof XApiError && e.code === "ambiguous-write" && e.dispatched); assert.equal(calls, 1);
});

for (const write of [false, true]) test(`X ${write ? "write" : "read"} stops a header wait even if fetch ignores abort`, async () => {
  let fire!: () => void, release!: (value: Response) => void, settled = false, cancelled = 0;
  const headers = new Promise<Response>(resolve => { release = resolve; });
  const body = new ReadableStream<Uint8Array>({ cancel() { cancelled++; return new Promise<void>(() => {}); } });
  const client = createXClient({ clientId: "owned-fixture", fetch: () => headers, setTimeout: callback => { fire = callback; return 1 as unknown as ReturnType<typeof setTimeout>; }, clearTimeout: () => {} });
  const pending = (write ? client.createXPost("synthetic-token", "owned text") : client.fetchXAccount("synthetic-token")).then(value => { settled = true; return { value }; }, error => { settled = true; return { error }; });
  await turn(); fire(); await turn(); const prompt = settled;
  release(new Response(body, { status: write ? 201 : 200 })); const result = await pending; await turn();
  assert.equal(prompt, true); assert.equal(cancelled, 1); assert.equal(body.locked, false);
  assert.ok("error" in result && result.error instanceof XApiError); assert.equal(result.error.code, write ? "ambiguous-write" : "upstream-unavailable"); assert.equal(result.error.dispatched, write);
});
test("X consumes a fetch rejection arriving after caller timeout", async () => {
  let fire!: () => void, reject!: (reason: Error) => void, settled = false;
  const headers = new Promise<Response>((_resolve, fail) => { reject = fail; });
  const client = createXClient({ clientId: "owned-fixture", fetch: () => headers, setTimeout: callback => { fire = callback; return 1 as unknown as ReturnType<typeof setTimeout>; }, clearTimeout: () => {} });
  const pending = client.fetchXAccount("synthetic-token").catch(error => { settled = true; return error; });
  await turn(); fire(); await turn(); const prompt = settled; reject(new Error("owned late rejection"));
  const error = await pending; await turn(); assert.equal(prompt, true); assert.ok(error instanceof XApiError && error.code === "upstream-unavailable");
});
test("X synchronous timeout refuses fetch admission", async () => {
  let fetches = 0;
  const client = createXClient({ clientId: "owned-fixture", fetch: async () => { fetches++; return new Response('{}'); }, setTimeout: callback => { callback(); return 1 as unknown as ReturnType<typeof setTimeout>; }, clearTimeout: () => {} });
  await assert.rejects(client.fetchXAccount("synthetic-token"), (e: unknown) => e instanceof XApiError && e.code === "upstream-unavailable"); assert.equal(fetches, 0);
});

for (const phase of ["headers", "body"] as const) test(`X refuses late ${phase} when timer delivery is held`, async t => {
  let tick = 0, cancelled = 0, reads = 0;
  t.mock.method(performance, "now", () => tick);
  const body = new ReadableStream<Uint8Array>({ pull(c) { tick = 10_000; if (reads++) c.close(); else c.enqueue(new TextEncoder().encode('{"data":{"id":"1","username":"owned","name":"owned"}}')); }, cancel() { cancelled++; } }, { highWaterMark: 0 });
  // Size refusal lets old late-header code settle without reading. A valid
  // body plus EOF lets old late-body code settle successfully rather than hang.
  const reply = new Response(body, phase === "headers" ? { headers: { "content-length": String(MAX_X_JSON_BYTES + 1) } } : undefined);
  const client = createXClient({ clientId: "owned-fixture", fetch: async () => { if (phase === "headers") tick = 10_000; return reply; }, setTimeout: () => 1 as unknown as ReturnType<typeof setTimeout>, clearTimeout: () => {} });
  await assert.rejects(client.fetchXAccount("synthetic-token"), (e: unknown) => e instanceof XApiError && e.code === "upstream-unavailable"); assert.equal(body.locked, false); assert.equal(cancelled, 1);
});
