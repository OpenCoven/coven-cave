import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import ts from "typescript";
import { transformSync } from "esbuild";
import { parseBoundedJsonBody } from "../voice/bounded-json.ts";
import { LOCAL_CODEX_BACKENDS } from "../local-codex.ts";
import { EMPTY_LOCAL_MODEL_SETTINGS } from "./local-models-settings.ts";
import { clearLocalCodexProbeCache, probeLocalCodexBackend } from "./local-codex-backends.ts";

const info = LOCAL_CODEX_BACKENDS["codex-lmstudio"];
const limit = 4 * 1024 * 1024;
function probe(response: Response) {
  clearLocalCodexProbeCache();
  return probeLocalCodexBackend(info, {
    env: {}, settings: EMPTY_LOCAL_MODEL_SETTINGS,
    fetchImpl: async () => response, lms: async () => "[]",
  });
}
function listing(size: number) {
  const prefix = '{"data":[],"padding":"';
  return Buffer.from(prefix + "x".repeat(size - prefix.length - 2) + '"}');
}

test("local backend refuses chunked HTTP JSON beyond 4 MiB and cancels unread data", async () => {
  let cancelled = 0;
  const bytes = listing(limit + 1);
  let part = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (part === 0) controller.enqueue(bytes.subarray(0, limit));
      else if (part === 1) controller.enqueue(bytes.subarray(limit));
      else controller.close();
      part++;
    },
    cancel() { cancelled++; },
  }, { highWaterMark: 0 });
  assert.equal((await probe(new Response(body))).kind, "invalid-response");
  assert.equal(cancelled, 1);
});

test("local backend refuses declared oversized HTTP JSON before reading and cancels its body", async () => {
  let cancelled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) { controller.enqueue(Buffer.from('{"data":[]}')); controller.close(); },
    cancel() { cancelled++; },
  }, { highWaterMark: 0 });
  assert.equal((await probe(new Response(body, { headers: { "content-length": String(limit + 1) } }))).kind, "invalid-response");
  assert.equal(cancelled, 1);
});

test("local backend rejects malformed UTF8 instead of accepting replacement characters", async () => {
  const bytes = Buffer.concat([Buffer.from('{"data":[],"padding":"'), Buffer.from([0xff]), Buffer.from('"}')]);
  assert.equal((await probe(new Response(bytes))).kind, "invalid-response");
});

test("local backend accepts HTTP JSON at the exact byte budget", async () => {
  assert.equal((await probe(new Response(listing(limit)))).kind, "available");
});


// Actual HTTP helper and parser; the timeout callback is deliberately withheld.
function deadlineHarness() {
  const source = readFileSync(new URL("./local-codex-backends.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("backend.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const names = new Set(["REQUEST_TIMEOUT_MS", "MAX_RESPONSE_BYTES"]);
  const nodes = ast.statements.filter((node) =>
    (ts.isVariableStatement(node) && node.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && names.has(d.name.text))) ||
    (ts.isClassDeclaration(node) && node.name?.text === "ProbeError") ||
    (ts.isFunctionDeclaration(node) && node.name?.text === "getJson"));
  assert.equal(nodes.length, 4);
  const code = transformSync(nodes.map((node) => node.getText(ast)).join("\n") + "\nexports.getJson=getJson;", { loader: "ts", format: "cjs" }).code;
  let elapsed = 0; const timeout = new AbortController(); const timers: number[] = [];
  const module = { exports: {} as { getJson: (fetchImpl: () => Promise<Response>, url: string) => Promise<unknown> } };
  runInContext(code, createContext({ module, exports: module.exports, performance: { now: () => elapsed }, AbortSignal: { timeout: (ms: number) => { timers.push(ms); return timeout.signal; } }, parseBoundedJsonBody }));
  return { run: (fetchImpl: () => Promise<Response>) => module.exports.getJson(fetchImpl, "https://fixture.invalid"), setElapsed: (ms: number) => { elapsed = ms; }, timers, signal: timeout.signal };
}

test("local HTTP deadline rejects late headers before reading the body", async () => {
  const h = deadlineHarness(); let reads = 0, cancelled = 0;
  const body = new ReadableStream<Uint8Array>({ pull(controller) { reads++; controller.enqueue(Buffer.from('{"ok":true}')); controller.close(); }, cancel() { cancelled++; } }, { highWaterMark: 0 });
  const pending = h.run(async () => { h.setElapsed(2_500); return new Response(body); });
  await assert.rejects(pending, (error: unknown) => (error as { kind?: string }).kind === "unreachable");
  assert.equal(reads, 0); assert.equal(cancelled, 1); assert.equal(h.signal.aborted, false); assert.deepEqual(h.timers, [2_500]);
});

test("local HTTP deadline rejects late JSON completion before its timeout callback", async () => {
  const h = deadlineHarness();
  const body = new ReadableStream<Uint8Array>({ pull(controller) { h.setElapsed(2_500); controller.enqueue(Buffer.from('{"ok":true}')); controller.close(); } }, { highWaterMark: 0 });
  await assert.rejects(h.run(async () => new Response(body)), (error: unknown) => (error as { kind?: string }).kind === "unreachable");
  assert.equal(h.signal.aborted, false);
});

test("local HTTP deadline accepts JSON completed within its elapsed budget", async () => {
  const h = deadlineHarness();
  const body = new ReadableStream<Uint8Array>({ pull(controller) { h.setElapsed(2_499); controller.enqueue(Buffer.from('{"ok":true}')); controller.close(); } }, { highWaterMark: 0 });
  assert.deepEqual(await h.run(async () => new Response(body)), { ok: true });
});
