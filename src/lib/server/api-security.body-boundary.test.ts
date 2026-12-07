// Actual shared parser and owned Web streams; no route auth, credentials or state access.
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { readJsonBody } from "./api-security.ts";
import { JsonBodyTooLargeError, parseBoundedJsonBody } from "../voice/bounded-json.ts";
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
function request(body: BodyInit, signal?: AbortSignal, contentType = "application/json") {
  return new Request("http://localhost/owned", { method: "PUT", headers: { "content-type": contentType }, body, signal, duplex: "half" } as RequestInit);
}

test("guarded JSON body refuses pre-abort instead of accepting a valid object", async () => {
  const c = new AbortController(); c.abort();
  const result = await readJsonBody(request('{}', c.signal), 8192);
  assert.equal(result.ok, false); if (!result.ok) assert.equal(result.response.status, 499);
});
test("guarded JSON body releases aborted stalled reads without awaiting source cancellation", async () => {
  const c = new AbortController(); let source!: ReadableStreamDefaultController<Uint8Array>; let cancellations = 0;
  const stream = new ReadableStream<Uint8Array>({ start(controller) { source = controller; }, cancel() { cancellations++; return new Promise<void>(() => {}); } });
  const req = request(stream, c.signal); let settled = false;
  const pending = readJsonBody(req, 8192).then((value) => { settled = true; return value; });
  await turn(); c.abort(); await turn(); const prompt = settled;
  // Release the original implementation's read so a regression cannot hang the test.
  try { source.close(); } catch { /* already cancelled by the guarded reader */ }
  const result = await pending;
  assert.equal(prompt, true); assert.equal(result.ok, false); if (!result.ok) assert.equal(result.response.status, 499);
  assert.equal(cancellations, 1); assert.equal(req.body?.locked, false); assert.equal(getEventListeners(req.signal, "abort").length, 0);
});
test("guarded JSON overflow cancels unread input and releases the lock despite a rejecting cancel", async () => {
  let cancellations = 0;
  const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(9)); }, cancel() { cancellations++; return Promise.reject(new Error("owned cancel refusal")); } });
  const req = request(stream); const result = await readJsonBody(req, 8); await turn();
  assert.equal(result.ok, false); if (!result.ok) assert.equal(result.response.status, 413);
  assert.equal(cancellations, 1); assert.equal(req.body?.locked, false);
});
test("guarded JSON refuses malformed UTF8 instead of publishing replacement text", async () => {
  const bytes = Buffer.concat([Buffer.from('{"value":"'), Buffer.from([0xff]), Buffer.from('"}')]);
  const result = await readJsonBody(request(bytes), 8192);
  assert.equal(result.ok, false); if (!result.ok) assert.equal(result.response.status, 400);
});
test("guarded JSON preserves an exact-limit object and releases its reader", async () => {
  const req = request('{"x":""}'); const result = await readJsonBody(req, 8);
  assert.equal(result.ok, true); if (result.ok) assert.deepEqual(result.body, { x: "" });
  assert.equal(req.body?.locked, false);
});
test("guarded JSON preserves media-type refusal", async () => {
  const result = await readJsonBody(request('{}', undefined, "text/plain"), 8);
  assert.equal(result.ok, false); if (!result.ok) assert.equal(result.response.status, 415);
});
test("guarded JSON preserves unexpected stream failure provenance", async () => {
  const reason = new Error("owned transport failure");
  const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.error(reason); } });
  await assert.rejects(readJsonBody(request(stream), 8192), (error: unknown) => error === reason);
});

test("bounded JSON pre-abort cancels an unread owned body without acquiring a lock", async () => {
  const controller = new AbortController(), reason = new Error("owned early abort"); let cancellations = 0;
  const body = new ReadableStream<Uint8Array>({ cancel() { cancellations++; return Promise.reject(new Error("owned source cancellation failed")); } }, { highWaterMark: 0 });
  controller.abort(reason); const req = request(body, controller.signal);
  await assert.rejects(parseBoundedJsonBody(req, 8), (error: unknown) => error === reason); await turn();
  assert.equal(cancellations, 1); assert.equal(req.body?.locked, false); assert.equal(getEventListeners(req.signal, "abort").length, 0);
});
test("bounded JSON declared-size refusal cancels unread input without waiting for source settlement", async () => {
  let cancellations = 0;
  const body = new ReadableStream<Uint8Array>({ cancel() { cancellations++; return new Promise<void>(() => {}); } }, { highWaterMark: 0 });
  const req = new Request("http://localhost/owned", { method: "PUT", body, headers: { "content-length": "9" }, duplex: "half" } as RequestInit);
  await assert.rejects(parseBoundedJsonBody(req, 8), JsonBodyTooLargeError);
  assert.equal(cancellations, 1); assert.equal(req.body?.locked, false);
});
for (const length of ["9", "Infinity"]) test(`guarded JSON declared length ${length} cancels unread body and preserves 413`, async () => {
  let cancellations = 0;
  const body = new ReadableStream<Uint8Array>({ cancel() { cancellations++; return new Promise<void>(() => {}); } }, { highWaterMark: 0 });
  const req = new Request("http://localhost/owned", { method: "PUT", body, headers: { "content-type": "application/json", "content-length": length }, duplex: "half" } as RequestInit);
  const result = await readJsonBody(req, 8);
  assert.equal(result.ok, false); if (!result.ok) assert.equal(result.response.status, 413);
  assert.equal(cancellations, 1); assert.equal(req.body?.locked, false);
});
test("guarded JSON media refusal cancels unread body despite source cancellation rejection", async () => {
  let cancellations = 0;
  const body = new ReadableStream<Uint8Array>({ cancel() { cancellations++; return Promise.reject(new Error("owned source cancellation failed")); } }, { highWaterMark: 0 });
  const req = request(body, undefined, "text/plain"), result = await readJsonBody(req, 8); await turn();
  assert.equal(result.ok, false); if (!result.ok) assert.equal(result.response.status, 415);
  assert.equal(cancellations, 1); assert.equal(req.body?.locked, false);
});
test("guarded JSON early refusal preserves an already-held reader lock", async () => {
  let cancellations = 0;
  const body = new ReadableStream<Uint8Array>({ cancel() { cancellations++; } }, { highWaterMark: 0 });
  const req = request(body, undefined, "text/plain"), reader = req.body!.getReader();
  try { const result = await readJsonBody(req, 8); await turn(); assert.equal(result.ok, false); if (!result.ok) assert.equal(result.response.status, 415); assert.equal(cancellations, 0); assert.equal(req.body?.locked, true); }
  finally { reader.releaseLock(); await body.cancel(); }
});

for (const budget of [-1, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1]) test(`bounded JSON refuses invalid byte budget ${budget} before reading`, async () => {
  let reads = 0, cancellations = 0;
  const body = new ReadableStream<Uint8Array>({ pull(controller) { reads++; controller.enqueue(new TextEncoder().encode("{}")); controller.close(); }, cancel() { cancellations++; return new Promise<void>(() => {}); } }, { highWaterMark: 0 });
  const req = request(body);
  await assert.rejects(parseBoundedJsonBody(req, budget), TypeError);
  assert.equal(reads, 0); assert.equal(cancellations, 1); assert.equal(req.body?.locked, false); assert.equal(getEventListeners(req.signal, "abort").length, 0);
});
test("bounded JSON zero budget remains a valid limit that refuses nonempty input", async () => {
  const req = request("{}"); await assert.rejects(parseBoundedJsonBody(req, 0), JsonBodyTooLargeError); assert.equal(req.body?.locked, false);
});
test("bounded JSON preserves a small body under the largest safe integer budget", async () => {
  const req = request("{}"); assert.deepEqual(await parseBoundedJsonBody(req, Number.MAX_SAFE_INTEGER), {}); assert.equal(req.body?.locked, false);
});
test("bounded JSON pre-abort keeps its reason ahead of an invalid budget", async () => {
  const controller = new AbortController(), reason = new Error("owned pre-abort priority"); controller.abort(reason);
  const req = request("{}", controller.signal); await assert.rejects(parseBoundedJsonBody(req, NaN), (error: unknown) => error === reason);
});
