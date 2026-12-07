// Actual helper code, synthetic Windows children only. No taskkill/Vault runs.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { transformSync } from "esbuild";
import { stripAnsi } from "./ansi.ts";
import { redactSecretText } from "./secret-redaction.ts";

const code = transformSync(readFileSync(new URL("./process-execution.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

function child(pid: number | undefined) {
  return Object.assign(new EventEmitter(), { pid, exitCode: null as number | null, signalCode: null as string | null,
    kills: [] as string[], kill(signal: string) { this.kills.push(signal); return true; } });
}

function harness(options: { root?: string; env?: Record<string, string | undefined>; throwSpawn?: boolean; poisonPrototype?: boolean } = {}) {
  const root = options.root ?? "C:\\Windows";
  const target = child(12345), killer = child(23456);
  const launches: unknown[][] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let nextTimer = 0;
  const modules: Record<string, unknown> = {
    "node:child_process": { spawn: (...args: unknown[]) => { launches.push(args); if (options.throwSpawn) throw new Error("private credential path"); return killer; } },
    "node:path": path, "node:string_decoder": { StringDecoder },
    "./ansi.ts": { stripAnsi }, "./secret-redaction.ts": { redactSecretText },
  };
  const module = { exports: {} as { terminateProcessTree: (child: unknown, options?: { graceMs?: number }) => Promise<boolean> } };
  const context = createContext({ module, exports: module.exports, Buffer,
    process: { platform: "win32", env: options.env ?? { SystemRoot: root, PATH: "C:\\attacker tools", HOME: "C:\\private", GITHUB_TOKEN: "fixture-secret", COVEN_CAVE_SIDECAR_TOKEN: "fixture-secret" } },
    require(name: string) { assert.ok(name in modules, `unexpected import ${name}`); return modules[name]; },
    setTimeout(fn: () => void, ms: number) { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
    clearTimeout(id: number) { timers.delete(id); },
  });
  runInContext(code, context);
  if (options.poisonPrototype) runInContext('Object.prototype.GITHUB_TOKEN = "fixture-prototype-secret";', context);
  const close = (owned: ReturnType<typeof child>, code: number) => { owned.exitCode = code; owned.emit("close", code); };
  return { target, killer, launches, timers, close, stop: (graceMs?: number) => module.exports.terminateProcessTree(target, { graceMs }),
    fire() { const first = timers.entries().next().value; assert.ok(first, "expected a live deadline"); const [id, timer] = first; timers.delete(id); timer.fn(); },
  };
}

test("Windows cleanup uses a direct system-directory executable and a credential-free environment", async () => {
  const h = harness({ root: "Z:\\工具 Windows" });
  const result = h.stop();
  h.close(h.target, 0); h.close(h.killer, 0);
  assert.equal(await result, true);
  const [command, args, options] = h.launches[0] as [string, string[], { env: Record<string, string>; shell: boolean; stdio: string; windowsHide: boolean }];
  assert.equal(command, "Z:\\工具 Windows\\System32\\taskkill.exe");
  assert.equal(JSON.stringify(args), '["/PID","12345","/T","/F"]');
  assert.equal(options.shell, false);
  assert.equal(options.stdio, "ignore");
  assert.equal(options.windowsHide, true);
  assert.ok(options.env);
  assert.deepEqual(Object.keys(options.env).sort(), ["SystemRoot", "WINDIR"]);
  assert.equal(options.env.SystemRoot, "Z:\\工具 Windows");
  assert.equal(h.timers.size, 0);
});

test("the cleanup environment cannot inherit credentials from an object prototype", async () => {
  const h = harness({ poisonPrototype: true }); const result = h.stop();
  h.close(h.target, 0); h.close(h.killer, 0); assert.equal(await result, true);
  const options = h.launches[0][2] as { env: Record<string, string> };
  assert.equal(options.env.GITHUB_TOKEN, undefined);
  const names = []; for (const key in options.env) names.push(key);
  assert.deepEqual(names.sort(), ["SystemRoot", "WINDIR"]);
});

test("taskkill timeout waits for its owned helper to close and cannot become success", async () => {
  const h = harness();
  let settled = false;
  const result = h.stop().then((value) => { settled = true; return value; });
  h.fire();
  await turn();
  assert.deepEqual(h.killer.kills, ["SIGKILL"]);
  assert.equal(settled, false);
  h.close(h.killer, 0);
  assert.equal(await result, false);
  assert.equal(h.target.kills.length, 0);
  assert.equal(h.timers.size, 0);
});

test("unreapable helper remains an explicit bounded cleanup failure", async () => {
  const h = harness();
  const result = h.stop();
  h.fire(); await turn();
  assert.deepEqual(h.killer.kills, ["SIGKILL"]);
  h.fire();
  assert.equal(await result, false);
  assert.equal(h.timers.size, 0);
});

test("a successful tool exit cannot certify a root that is still alive", async () => {
  const h = harness();
  let settled = false;
  const result = h.stop().then((value) => { settled = true; return value; });
  h.close(h.killer, 0); await turn();
  assert.equal(settled, false);
  h.fire();
  assert.equal(await result, false);
  assert.equal(h.timers.size, 0);
});

test("invalid PID, deadline or already-exited root cannot launch a killer", async () => {
  for (const pid of [0, -1, NaN, Infinity, 1.5, 0x1_0000_0000]) {
    const h = harness(); h.target.pid = pid;
    const result = h.stop(); h.close(h.killer, 1);
    assert.equal(await result, false); assert.equal(h.launches.length, 0);
  }
  for (const grace of [0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER]) {
    const h = harness(); const result = h.stop(grace); h.close(h.killer, 1);
    assert.equal(await result, false); assert.equal(h.launches.length, 0);
  }
  const h = harness(); h.close(h.target, 0);
  const result = h.stop(); h.close(h.killer, 1);
  assert.equal(await result, false); assert.equal(h.launches.length, 0);
});

test("unresolved or ambiguous Windows roots fail without executable search", async () => {
  for (const env of [{}, { SystemRoot: "relative" }, { SystemRoot: "\\\\server\\share" }, { SystemRoot: "C:\\x\\..\\Windows" }, { SystemRoot: "C:\\Windows:stream" }, { SystemRoot: "C:\\Windows. " }, { SystemRoot: "C:\\Windows", SYSTEMROOT: "D:\\Other" }]) {
    const h = harness({ env }); const result = h.stop(); h.close(h.killer, 1);
    assert.equal(await result, false); assert.equal(h.launches.length, 0);
  }
});

test("an immediate close from killing the helper is fenced as failure", async () => {
  const h = harness();
  h.killer.kill = (signal: string) => { h.killer.kills.push(signal); h.close(h.killer, 0); return true; };
  const result = h.stop(); h.fire();
  assert.equal(await result, false);
  assert.deepEqual(h.killer.kills, ["SIGKILL"]);
  assert.equal(h.timers.size, 0);
});

test("an error from a live helper triggers owned teardown before resolving", async () => {
  const h = harness();
  let settled = false;
  const result = h.stop().then((value) => { settled = true; return value; });
  h.killer.emit("error", new Error("fixture helper failure")); await turn();
  assert.deepEqual(h.killer.kills, ["SIGKILL"]);
  assert.equal(settled, false);
  h.close(h.killer, 1);
  assert.equal(await result, false); assert.equal(h.timers.size, 0);
});

test("a failed kill attempt is bounded without claiming helper exit", async () => {
  const h = harness();
  h.killer.kill = () => { throw new Error("fixture permission denial"); };
  const result = h.stop(); h.fire(); await turn(); h.fire();
  assert.equal(await result, false); assert.equal(h.timers.size, 0);
});

test("root exit can complete a successful tool result and failed tools stay false", async () => {
  const h = harness({ env: { sYsTeMrOoT: "C:/Windows" } });
  let settled = false;
  const result = h.stop().then((value) => { settled = true; return value; });
  h.close(h.killer, 0); await turn(); assert.equal(settled, false);
  h.close(h.target, 0); assert.equal(await result, true); assert.equal(h.timers.size, 0);
  const failure = harness(); const failed = failure.stop(); failure.close(failure.killer, 1);
  assert.equal(await failed, false); assert.equal(failure.timers.size, 0);
});

test("spawn failures settle false without path-bearing errors or live timers", async () => {
  const synchronous = harness({ throwSpawn: true });
  assert.equal(await synchronous.stop(), false);
  const asyncFailure = harness(); const result = asyncFailure.stop();
  asyncFailure.killer.pid = undefined;
  asyncFailure.killer.emit("error", new Error("private credential path"));
  assert.equal(await result, false);
  assert.equal(asyncFailure.timers.size, 0);
});
