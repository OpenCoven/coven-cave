// Actual local preflight block and Stop registry, isolated dependency edges.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { test } from "node:test";
import ts from "typescript";
import { transformSync } from "esbuild";
const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const blocks: ts.IfStatement[] = [];
function visit(node: ts.Node) { if (ts.isIfStatement(node) && node.expression.getText(ast) === "isLocalCodexHarness(binding.harness)") blocks.push(node); ts.forEachChild(node, visit); }
visit(ast); assert.equal(blocks.length, 1);
const code = transformSync(`exports.run=async()=>{let localCodexConfigArgs;${blocks[0].getText(ast)};return {continued:true,configArgs:localCodexConfigArgs};}`, { loader: "ts", format: "cjs" }).code;
const registryCode = transformSync(readFileSync(new URL("../../../../lib/server/chat-stop-registry.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
type Handle = { stopRequested: boolean };
type Registry = { tryRegisterChatRun: (keys: string[], options: { runId: string }) => Handle | null; setChatRunStopHandler: (handle: Handle, kill: () => void) => void; requestOrQueueChatStop: (id: string) => string };
function harness(existing = false) {
  const registry = { exports: {} as Registry };
  runInContext(registryCode, createContext({ module: registry, exports: registry.exports, require: (name: string) => { assert.equal(name, "./sessions-list-cache.ts"); return { invalidateSessionsListCache() {} }; } }));
  const admission = { handle: existing ? registry.exports.tryRegisterChatRun(["owned-run", "owned-chat"], { runId: "owned-run" }) : null };
  const request = new AbortController(); let captured: AbortSignal | undefined; let release!: () => void; let applied = 0; let calls = 0;
  const module = { exports: {} as { run: () => Promise<Response | { continued: boolean }> } };
  runInContext(code, createContext({ module, exports: module.exports, AbortController, admission, body: { runId: "owned-run", sessionId: existing ? "owned-chat" : undefined }, req: { signal: request.signal }, binding: { harness: "codex-lmstudio" }, sshRuntime: false, desiredModel: "lmstudio/fixture", cleanModelId: (value: string) => value, isLocalCodexHarness: () => true, localCodexBackendInfo: () => ({ label: "LM Studio", product: "LM Studio" }), localRuntimePlan: { env: {} }, codexDirect: true, applyLocalCodexSpawnEnv: () => { applied++; }, NextResponse: { json: (value: unknown, init?: ResponseInit) => Response.json(value, init) }, tryRegisterChatRun: registry.exports.tryRegisterChatRun, setChatRunStopHandler: registry.exports.setChatRunStopHandler,
    preflightLocalCodex: (_harness: string, _model: string, options?: { signal?: AbortSignal }) => {
      calls++; captured = options?.signal;
      return new Promise((resolve, reject) => { release = () => resolve({ ok: true, configArgs: ["--owned-fixture"] }); if (captured?.aborted) reject(captured.reason); else captured?.addEventListener("abort", () => reject(captured?.reason), { once: true }); });
    },
  }));
  return { run: module.exports.run, stop: () => registry.exports.requestOrQueueChatStop("owned-run"), request, signal: () => captured, release: () => release(), applied: () => applied, calls: () => calls, admission };
}
for (const existing of [false, true]) for (const early of [false, true]) test(`local chat preflight honors ${early ? "queued" : "active"} Stop for ${existing ? "existing" : "new"} chat`, async () => {
  const h = harness(existing); if (early) h.stop(); let settled = false;
  const pending = h.run().then((value) => { settled = true; return value; });
  await turn(); if (!early) h.stop(); await turn(); const prompt = settled; h.release(); const result = await pending;
  assert.equal(prompt, true); assert.equal((result as Response).status, 499); assert.equal(h.signal()?.aborted, true); assert.equal(h.applied(), 0);
});
test("local chat preflight preserves resumable work on transport abort", async () => {
  const h = harness(); let settled = false; const pending = h.run().then((value) => { settled = true; return value; });
  await turn(); h.request.abort(); await turn(); const detachedPending = !settled; h.release(); const result = await pending;
  assert.ok(h.signal()); assert.notEqual(h.signal(), h.request.signal); assert.equal(h.signal()?.aborted, false); assert.equal(detachedPending, true); assert.equal((result as { continued: boolean }).continued, true); assert.equal(h.applied(), 1);
});
