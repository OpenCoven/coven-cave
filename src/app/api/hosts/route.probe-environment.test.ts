// Extract the actual private probe; never load config, Vault, fleet clients or SSH.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { createContext, runInContext } from "node:vm";
import { test } from "node:test";
import ts from "typescript";
import { transformSync } from "esbuild";
import { scrubInheritedProcessModeEnv, scrubSidecarInternalEnv } from "../../../lib/child-spawn-env.ts";

const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const probe = ast.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "probeSshHost");
assert.ok(probe);
const code = transformSync(`export ${probe.getText(ast)}`, { loader: "ts", format: "cjs" }).code;

for (const platform of ["darwin", "win32"] as const) test(`host registry SSH probe scrubs internal environment on ${platform}`, async () => {
  const env = { PATH: "/fixture path/工具", HOME: "/fixture home", SSH_AUTH_SOCK: "/fixture agent", GITHUB_TOKEN: "fixture-only-token", NODE_OPTIONS: "fixture-only-option", COVEN_CAVE_TOKEN: "fixture-only-local-token", NODE_ENV: "production" };
  const before = { ...env };
  const launches: unknown[][] = [];
  const child = new EventEmitter();
  const module = { exports: {} as { probeSshHost?: (host: string) => Promise<boolean> } };
  runInContext(code, createContext({ module, exports: module.exports, process: { platform, env },
    performance: { now: () => 0 }, PROBE_TIMEOUT_MS: 3500,
    scrubSidecarInternalEnv: (value: NodeJS.ProcessEnv) => scrubSidecarInternalEnv(value, platform),
    scrubInheritedProcessModeEnv: (value: NodeJS.ProcessEnv) => scrubInheritedProcessModeEnv(value, platform),
    spawn: (...args: unknown[]) => { launches.push(args); return child; },
    terminateProcessTree: async () => true,
    setTimeout: () => 1, clearTimeout: () => {},
  }));
  const pending = module.exports.probeSshHost!("fixture-host");
  child.emit("close", 0);
  assert.equal(await pending, true);
  const [command, args, options] = launches[0] as [string, string[], { env?: NodeJS.ProcessEnv; shell?: boolean; stdio?: string }];
  assert.equal(command, "ssh");
  assert.deepEqual(Array.from(args), ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=3", "--", "fixture-host", "true"]);
  assert.ok(options.env, "probe must not implicitly inherit the complete parent environment");
  for (const key of ["GITHUB_TOKEN", "NODE_OPTIONS", "COVEN_CAVE_TOKEN", "NODE_ENV"]) assert.equal(options.env[key], undefined, key);
  for (const key of ["PATH", "HOME", "SSH_AUTH_SOCK"]) assert.equal(options.env[key], env[key as keyof typeof env], key);
  assert.equal(options.shell, false);
  assert.equal(options.stdio, "ignore");
  assert.deepEqual(env, before, "parent environment remains unchanged");
});

for (const mode of ["pending", "rejected"]) test(`host registry timeout preserves cleanup settlement when ${mode}`, async () => {
  const child = new EventEmitter();
  let timer!: () => void;
  let finishCleanup!: (value: boolean) => void;
  let rejectCleanup!: (error: Error) => void;
  const cleanup = new Promise<boolean>((resolve, reject) => { finishCleanup = resolve; rejectCleanup = reject; });
  let calls = 0;
  const module = { exports: {} as { probeSshHost?: (host: string) => Promise<boolean> } };
  runInContext(code, createContext({ module, exports: module.exports, process: { platform: "darwin", env: {} },
    performance: { now: () => 0 }, PROBE_TIMEOUT_MS: 3500, scrubSidecarInternalEnv, scrubInheritedProcessModeEnv,
    spawn: () => child,
    terminateProcessTree: () => { calls++; return cleanup; },
    setTimeout: (callback: () => void) => { timer = callback; return callback; }, clearTimeout: () => {},
  }));
  let settled = false;
  const pending = module.exports.probeSshHost!("fixture-host").then((value) => { settled = true; return value; });
  try {
    timer();
    if (mode === "rejected") rejectCleanup(new Error("fixture cleanup refusal"));
    else child.emit("close", 0);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(calls, 1);
    assert.equal(settled, mode === "rejected", "timeout must await cleanup settlement and consume rejection");
    finishCleanup(false);
    assert.equal(await pending, false);
  } finally {
    finishCleanup(false);
    child.emit("error", new Error("fixture release"));
    await pending;
  }
});

for (const elapsed of [3500, 3501]) test(`host registry rejects close observed at ${elapsed}ms before timer dispatch`, async () => {
  const child = new EventEmitter();
  let now = 0;
  let calls = 0;
  const module = { exports: {} as { probeSshHost?: (host: string) => Promise<boolean> } };
  runInContext(code, createContext({ module, exports: module.exports, process: { platform: "darwin", env: {} },
    performance: { now: () => now }, PROBE_TIMEOUT_MS: 3500,
    scrubSidecarInternalEnv, scrubInheritedProcessModeEnv,
    spawn: () => child,
    terminateProcessTree: async () => { calls++; return false; },
    setTimeout: () => 1, clearTimeout: () => {},
  }));
  const pending = module.exports.probeSshHost!("fixture-host");
  now = elapsed;
  child.emit("close", 0);
  assert.equal(await pending, false, "a late observation cannot establish timely reachability");
  assert.equal(calls, 1, "expired observation follows existing timeout cleanup path");
});

for (const preaborted of [true, false]) test(`host registry cancellation ${preaborted ? "before spawn" : "during probe"} refuses reachability`, async () => {
  const child = new EventEmitter();
  const controller = new AbortController();
  let spawns = 0, cleanups = 0;
  let finishCleanup!: (value: boolean) => void;
  const cleanup = new Promise<boolean>((resolve) => { finishCleanup = resolve; });
  const module = { exports: {} as { probeSshHost?: (host: string, signal: AbortSignal) => Promise<boolean> } };
  runInContext(code, createContext({ module, exports: module.exports, process: { platform: "darwin", env: {} },
    performance: { now: () => 0 }, PROBE_TIMEOUT_MS: 3500,
    scrubSidecarInternalEnv, scrubInheritedProcessModeEnv,
    spawn: () => { spawns++; return child; },
    terminateProcessTree: () => { cleanups++; return cleanup; },
    setTimeout: () => 1, clearTimeout: () => {},
  }));
  if (preaborted) controller.abort();
  let settled = false;
  const pending = module.exports.probeSshHost!("fixture-host", controller.signal).then((value) => { settled = true; return value; });
  try {
    if (!preaborted) controller.abort();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(spawns, preaborted ? 0 : 1);
    assert.equal(cleanups, preaborted ? 0 : 1);
    if (!preaborted) {
      child.emit("close", 0);
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(settled, false, "abort must retain cleanup settlement ordering");
    }
    finishCleanup(false);
    assert.equal(await pending, false);
  } finally { finishCleanup(false); child.emit("close", 1); await pending; }
});
