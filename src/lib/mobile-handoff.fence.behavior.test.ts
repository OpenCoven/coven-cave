// Transport-only extraction: no lease files, Tailscale, tokens or fixed ports.
import assert from "node:assert/strict";
import { once, EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, createConnection, type Server } from "node:net";
import { createContext, runInContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import { transformSync } from "esbuild";

test("Tailscale reclamation fence release cannot be held open by an accepted idle client", { timeout: 5000 }, async () => {
  const source = readFileSync(new URL("./mobile-handoff.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("mobile-handoff.ts", source, ts.ScriptTarget.Latest, true);
  const fn = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "acquireTailscaleServeReclamationFence");
  assert.ok(fn);
  let server!: Server;
  const module = { exports: {} as { acquireTailscaleServeReclamationFence(): Promise<{ release(): Promise<void> } | null> } };
  runInContext(transformSync(fn.getText(ast) + "\nexport { acquireTailscaleServeReclamationFence };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, setTimeout, clearTimeout, AbortController, performance,
      TAILSCALE_SERVE_RECLAMATION_PORT: 0, TAILSCALE_SERVE_RECLAMATION_TIMEOUT_MS: 500,
      createServer() { server = createServer(); return server; },
    }));
  const fence = await module.exports.acquireTailscaleServeReclamationFence();
  assert.ok(fence);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const accepted = once(server, "connection");
  const client = createConnection({ host: "127.0.0.1", port: address.port });
  client.on("error", () => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await accepted;
    assert.equal(server.listening, true, "An incoming client must not release the fence");
    await Promise.race([
      fence.release(),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("Idle client held fence release open")), 1000); }),
    ]);
    assert.equal(server.listening, false);
  } finally {
    clearTimeout(timer);
    client.destroy();
    server.close();
  }
});

for (const scenario of ["timeout", "late-listen", "throw"] as const) test(`Tailscale reclamation fence cancels an unsuccessful bind: ${scenario}`, async () => {
  const source = readFileSync(new URL("./mobile-handoff.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("mobile-handoff.ts", source, ts.ScriptTarget.Latest, true);
  const fn = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "acquireTailscaleServeReclamationFence");
  assert.ok(fn);
  let timeout!: () => void;
  let listening!: () => void;
  let signal: AbortSignal | undefined;
  let now = 0, closes = 0;
  const server = Object.assign(new EventEmitter(), {
    close() { closes++; },
    unref() {},
    listen(options: { signal?: AbortSignal }, callback: () => void) {
      signal = options.signal;
      listening = callback;
      if (scenario === "throw") throw new Error("Synthetic bind failure");
    },
  });
  const module = { exports: {} as { acquireTailscaleServeReclamationFence(): Promise<unknown> } };
  runInContext(transformSync(fn.getText(ast) + "\nexport { acquireTailscaleServeReclamationFence };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, AbortController,
      performance: { now: () => now }, setTimeout(callback: () => void) { timeout = callback; return 1; }, clearTimeout() {},
      TAILSCALE_SERVE_RECLAMATION_PORT: 0, TAILSCALE_SERVE_RECLAMATION_TIMEOUT_MS: 500,
      createServer() { return server; },
    }));
  const pending = module.exports.acquireTailscaleServeReclamationFence();
  if (scenario === "timeout") timeout();
  if (scenario === "late-listen") { now = 500; listening(); }
  assert.equal(await pending, null, "An unsuccessful or late bind must refuse the fence");
  assert.equal(signal?.aborted, true, "Cancel the native bind, not only a JavaScript timer");
  assert.ok(closes > 0, "Close only the owned server after refusal");
});

for (const code of ["EPERM", "EACCES", "EINTR", "EINVAL", "no-code", "ESRCH", "live"]) test(`Tailscale lease recovery requires definite process absence: ${code}`, async () => {
  const source = readFileSync(new URL("./mobile-handoff.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("mobile-handoff.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set(["nodeErrorCode", "parseTailscaleServeLeaseRecord", "tailscaleServeLeaseCandidatePath", "processIsAlive", "unlinkIfPresent", "recoverStaleTailscaleServeLease"]);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name && names.has(node.name.text));
  assert.equal(selected.length, names.size);
  const module = { exports: {} as {
    processIsAlive(pid: number): boolean;
    recoverStaleTailscaleServeLease(options: unknown): Promise<boolean>;
  } };
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n") + "\nexport { processIsAlive };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, TAILSCALE_SERVE_LEASE_VERSION: 1,
      process: { kill(pid: number, signal: number) {
        assert.equal(pid, 424242); assert.equal(signal, 0);
        if (code === "live") return;
        throw Object.assign(new Error("Synthetic liveness probe"), code === "no-code" ? {} : { code });
      } },
    }));
  let unlinks = 0, fences = 0, releases = 0;
  const recovered = await module.exports.recoverStaleTailscaleServeLease({
    path: "/synthetic/lease",
    fs: {
      readFile: async () => JSON.stringify({ version: 1, pid: 424242, token: "owned-fixture" }),
      stat: async () => ({ dev: 1, ino: 1 }),
      unlink: async () => { unlinks++; },
    },
    isProcessAlive: module.exports.processIsAlive,
    acquireReclamationFence: async () => { fences++; return { release: async () => { releases++; } }; },
  });
  const absent = code === "ESRCH";
  assert.equal(recovered, absent, "Unknown liveness must preserve the lease");
  assert.equal(fences, absent ? 1 : 0);
  assert.equal(unlinks, absent ? 2 : 0, "Only definite absence may authorize unlinking");
  assert.equal(releases, absent ? 1 : 0);
});
