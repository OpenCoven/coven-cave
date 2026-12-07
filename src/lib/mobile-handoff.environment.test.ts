// Exercise the whole production module with filesystem/process primitives stubbed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { transformSync } from "esbuild";

const code = transformSync(readFileSync(new URL("./mobile-handoff.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
type Mobile = { tailscaleSpawnEnv(options?: { purpose: "status-probe" }): Record<string, string>; tailscaleBin(): string };
function harness(source: Record<string, string>, platform = "darwin") {
  const shells: unknown[][] = [];
  const files: unknown[] = [];
  const modules: Record<string, unknown> = {
    "node:crypto": { randomUUID },
    "node:child_process": { execFileSync: (...args: unknown[]) => { shells.push(args); return "/shell-only/credential-path\n"; }, spawn: () => { throw new Error("No process may be launched by environment construction"); } },
    "node:fs": { existsSync: (file: unknown) => { files.push(file); return true; }, statSync: (file: unknown) => { files.push(file); return { isFile: () => true }; } },
    "node:fs/promises": {},
    "node:os": { homedir: () => "/fixture home" },
    "node:net": {},
    "node:path": platform === "win32" ? path.win32 : path.posix,
    "../../scripts/ports.mjs": { CAVE_PORTS: {} },
    "./mobile-access-token.ts": {},
    "./coven-bin.ts": { scrubSidecarInternalEnv: (env: unknown) => env },
    "./mobile-token-refresh.ts": {},
    "./process-execution.ts": {},
  };
  const module = { exports: {} as Mobile };
  runInContext(code, createContext({ module, exports: module.exports, process: { env: source, platform },
    require(name: string) { assert.ok(name in modules, `unexpected import ${name}`); return modules[name]; },
  }));
  return { ...module.exports, shells, files };
}
const probe = { purpose: "status-probe" as const };

test("status environment excludes unrelated credentials and runtime injection without a shell", () => {
  const h = harness({ HOME: "/fixture home/工具", PATH: "/fixture bin", USER: "fixture", LANG: "en_US.UTF-8", TERM: "xterm",
    OPENAI_API_KEY: "fixture-secret", RANDOM_PASSWORD: "fixture-secret", TS_AUTHKEY: "fixture-secret", COVEN_CAVE_API_TOKEN: "fixture-secret",
    GITHUB_TOKEN: "fixture-secret", NODE_OPTIONS: "--require /fixture/inject", LD_PRELOAD: "/fixture/inject", DYLD_INSERT_LIBRARIES: "/fixture/inject", SHELL: "/fixture shell" });
  const env = h.tailscaleSpawnEnv(probe);
  assert.equal(env.HOME, "/fixture home/工具"); assert.equal(env.USER, "fixture"); assert.equal(env.LANG, "en_US.UTF-8"); assert.equal(env.TERM, "xterm");
  for (const key of ["OPENAI_API_KEY", "RANDOM_PASSWORD", "TS_AUTHKEY", "COVEN_CAVE_API_TOKEN", "GITHUB_TOKEN", "NODE_OPTIONS", "LD_PRELOAD", "DYLD_INSERT_LIBRARIES", "SHELL"]) assert.equal(env[key], undefined, key);
  assert.equal(Object.getPrototypeOf(env), null); assert.equal(h.shells.length, 0); assert.equal(h.files.length, 0);
});

test("status environment preserves GUI defaults, spaces, Unicode and an empty or missing TERM", () => {
  for (const TERM of [undefined, "", "   ", "screen-256color"]) {
    const h = harness({ PATH: "/custom tools/工具:/usr/bin:/custom tools/工具", ...(TERM !== undefined ? { TERM } : {}) });
    const env = h.tailscaleSpawnEnv(probe);
    assert.equal(env.TERM, TERM?.trim() ? TERM : "dumb");
    const parts = env.PATH.split(":"); assert.ok(parts.includes("/Applications/Tailscale.app/Contents/MacOS")); assert.ok(parts.includes("/opt/homebrew/bin"));
    assert.ok(parts.includes("/usr/local/bin")); assert.ok(parts.includes("/usr/bin")); assert.ok(parts.includes("/bin"));
    assert.equal(parts.filter((part) => part === "/custom tools/工具").length, 1); assert.equal(h.shells.length, 0);
  }
});

test("status environment cannot reuse login-shell PATH cached by another Tailscale operation", () => {
  const h = harness({ PATH: "/fixture bin", TERM: "dumb" }); h.tailscaleSpawnEnv(); assert.equal(h.shells.length, 1);
  const env = h.tailscaleSpawnEnv(probe);
  assert.ok(!env.PATH.includes("/shell-only/credential-path")); assert.equal(h.shells.length, 1);
});

test("status environment reads only allowed own values and cannot inherit prototype credentials", () => {
  const source = Object.create({ API_KEY: "prototype-secret", HOME: "/inherited home", PATH: "/inherited path" });
  Object.defineProperty(source, "SECRET_GETTER", { enumerable: true, get() { throw new Error("unrelated credential value was read"); } });
  source.TERM = "dumb";
  const h = harness(source); const env = h.tailscaleSpawnEnv(probe);
  assert.equal(env.HOME, undefined); assert.equal(env.API_KEY, undefined); assert.ok(!env.PATH.includes("/inherited path")); assert.equal(Object.getPrototypeOf(env), null);
});

test("Windows status environment canonicalizes OS key casing and preserves native path separators", () => {
  const h = harness({ Path: 'C:\\Tools 工具;C:\\Program Files\\Tailscale', systemroot: 'C:\\Windows', windir: 'C:\\Windows', UserProfile: 'C:\\Users\\Fixture 人', Temp: 'C:\\Temp Space', APPDATA: 'C:\\Users\\Fixture 人\\AppData\\Roaming', NODE_OPTIONS: "fixture-injection", openai_api_key: "fixture-secret" }, "win32");
  const env = h.tailscaleSpawnEnv(probe);
  assert.equal(env.SystemRoot, 'C:\\Windows'); assert.equal(env.WINDIR, 'C:\\Windows'); assert.equal(env.USERPROFILE, 'C:\\Users\\Fixture 人'); assert.equal(env.TEMP, 'C:\\Temp Space');
  assert.equal(env.APPDATA, 'C:\\Users\\Fixture 人\\AppData\\Roaming'); assert.equal(env.PATH, 'C:\\Tools 工具;C:\\Program Files\\Tailscale');
  assert.equal(env.NODE_OPTIONS, undefined); assert.equal(env.openai_api_key, undefined); assert.equal(h.shells.length, 0);
});

test("Windows status environment refuses conflicting case-variant system settings", () => {
  const h = harness({ PATH: 'C:\\One', Path: 'D:\\Two', SystemRoot: 'C:\\Windows' }, "win32");
  assert.throws(() => h.tailscaleSpawnEnv(probe), /ambiguous/i); assert.equal(h.shells.length, 0);
});

test("status environment does not change the established explicit binary override", () => {
  const h = harness({ TAILSCALE_BIN: "/fixture tools/工具/tailscale", PATH: "/fixture bin" });
  h.tailscaleSpawnEnv(probe); assert.equal(h.tailscaleBin(), "/fixture tools/工具/tailscale"); assert.equal(h.shells.length, 0);
});


test("the actual Tailscale status boundary requests the restricted mode from the actual builder", async () => {
  const h = harness({ HOME: "/fixture home/工具", PATH: "/fixture bin", OPENAI_API_KEY: "fixture-secret", NODE_OPTIONS: "--require fixture-injection" });
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
  let supplied: Record<string, unknown> | undefined;
  let purpose: unknown;
  const boundary = transformSync(readFileSync(new URL("./server/tailscale-devices.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
  const module = { exports: {} as { loadTailscaleDevices(): Promise<{ ok: boolean }> } };
  const modules: Record<string, unknown> = {
    "node:child_process": { spawn: (_command: string, _args: string[], options: Record<string, unknown>) => { supplied = options; return child; } },
    "node:string_decoder": { StringDecoder },
    "../mobile-handoff.ts": { tailscaleBin: h.tailscaleBin, tailscaleSpawnEnv: (options: Parameters<Mobile["tailscaleSpawnEnv"]>[0]) => { purpose = options?.purpose; return h.tailscaleSpawnEnv(options); } },
    "../process-execution.ts": { terminateProcessTree: async () => true },
  };
  runInContext(boundary, createContext({ module, exports: module.exports, Buffer, performance, process: { platform: "darwin" },
    require(name: string) { assert.ok(name in modules, `unexpected import ${name}`); return modules[name]; }, setTimeout, clearTimeout,
  }));
  const result = module.exports.loadTailscaleDevices(); child.stdout.write('{"Self":{"HostName":"fixture"}}'); child.emit("close", 0);
  assert.equal((await result).ok, true); assert.equal(purpose, "status-probe");
  assert.ok(supplied); const env = supplied.env as Record<string, string>;
  assert.equal(env.OPENAI_API_KEY, undefined); assert.equal(env.NODE_OPTIONS, undefined); assert.equal(h.shells.length, 0); assert.equal(Object.getPrototypeOf(env), null);
});
