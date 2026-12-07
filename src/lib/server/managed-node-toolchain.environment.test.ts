// Actual probe module and owned Node consumers; filesystem/platform discovery is controlled.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { createContext, runInContext } from "node:vm";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { MANAGED_NODE_VERSION } from "../onboarding-prerequisites.ts";
import { scrubInheritedProcessModeEnv, scrubSidecarInternalEnv } from "../child-spawn-env.ts";
const code = transformSync(readFileSync(new URL("./managed-node-toolchain.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
const exec = promisify(execFile);
const script = "process.stdout.write(JSON.stringify({keys:Object.keys(process.env),home:process.env.HOME,path:process.env.PATH,prefix:process.env.NPM_CONFIG_PREFIX}))";
function harness(platform: NodeJS.Platform, poisonPrototype = false) {
  const modules: Record<string, unknown> = {
    "node:child_process": { execFile: () => { throw new Error("Default managed executable is not admitted by this fixture"); } },
    "node:crypto": crypto, "node:fs": { existsSync: () => true }, "node:fs/promises": {},
    "node:os": { homedir: () => "/owned-home" }, "node:path": path, "node:util": { promisify },
    "../onboarding-prerequisites.ts": { MANAGED_NODE_VERSION }, "./managed-node-archive.ts": {}, "./owned-directory-write.ts": {},
    "../child-spawn-env.ts": { scrubInheritedProcessModeEnv, scrubSidecarInternalEnv },
  };
  const module = { exports: {} as { probeManagedNodeToolchain: (options: object) => Promise<{ status: string }> } };
  const context = createContext({ module, exports: module.exports, Buffer, performance, process: { platform, arch: "x64", env: {} }, require: (name: string) => { assert.ok(Object.hasOwn(modules, name), name); return modules[name]; } });
  runInContext(code, context);
  if (poisonPrototype) runInContext('Object.prototype.GITHUB_TOKEN = "owned-prototype-token";', context);
  return module.exports.probeManagedNodeToolchain;
}
async function observe(platform: NodeJS.Platform, source: NodeJS.ProcessEnv, poisonPrototype = false) {
  const observations: Array<{ keys: string[]; home: string; path: string; prefix: string }> = [];
  const probe = harness(platform, poisonPrototype);
  const result = await probe({ platform, architecture: "x64", home: platform === "win32" ? "C:\\owned-home" : "/owned-home", env: source,
    exec: (_file: string, _args: readonly string[], options: object) => {
      const pending = exec(process.execPath, ["-e", script], { ...options, encoding: "utf8" });
      const mapped = pending.then(({ stdout }) => { observations.push(JSON.parse(stdout)); return { stdout: `v${MANAGED_NODE_VERSION}`, stderr: "" }; });
      return Object.assign(mapped, { child: pending.child });
    },
  });
  assert.equal(result.status, "ready"); assert.equal(observations.length, 2);
  return observations;
}
for (const platform of ["darwin", "win32"] as const) test(`managed version probes scrub launcher controls for ${platform} without mutating their source`, async () => {
  const source = Object.freeze({ NODE_ENV: "production", INIT_CWD: "/owned-launch", PNPM_SCRIPT_SRC_DIR: "/owned-script", NODE_OPTIONS: "--max-old-space-size=64", NPM_CONFIG_NODE_OPTIONS: "--max-old-space-size=64", GITHUB_TOKEN: "owned-token", COVEN_CAVE_AUTH_TOKEN: "owned-token", __NEXT_PRIVATE_PREBUNDLED_REACT: "owned-mode", HOME: "/owned home/工具", LANG: "C", PATH: "/usr/bin:/bin",
    ...(platform === "win32" ? { Node_Options: "--max-old-space-size=64", GitHub_Token: "owned-case-token", Node_Env: "production", coven_cave_auth_token: "owned-case-token", SystemRoot: process.env.SystemRoot ?? "C:\\Windows" } : {}),
  }) as NodeJS.ProcessEnv;
  const before = { ...source };
  for (const observation of await observe(platform, source)) {
    const keys = platform === "win32" ? observation.keys.map((key) => key.toUpperCase()) : observation.keys;
    for (const key of ["NODE_ENV", "INIT_CWD", "PNPM_SCRIPT_SRC_DIR", "NODE_OPTIONS", "NPM_CONFIG_NODE_OPTIONS", "GITHUB_TOKEN", "COVEN_CAVE_AUTH_TOKEN", "__NEXT_PRIVATE_PREBUNDLED_REACT"]) assert.equal(keys.includes(key), false, key);
    assert.equal(observation.home, "/owned home/工具"); assert.ok(observation.path); assert.ok(observation.prefix);
  }
  assert.deepEqual({ ...source }, before);
});
test("managed version probes cannot inherit a forbidden key from their environment prototype", async () => {
  const source = Object.freeze({ NODE_ENV: "test", HOME: "/owned-home", PATH: "/usr/bin:/bin" }) as NodeJS.ProcessEnv;
  for (const observation of await observe("darwin", source, true)) assert.equal(observation.keys.includes("GITHUB_TOKEN"), false);
});

for (const platform of ["darwin", "win32"] as const) test(`managed version probes exclude unrelated credentials and unknown keys on ${platform}`, async () => {
  const privateKeys = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "AWS_SESSION_TOKEN", "AZURE_CLIENT_SECRET", "UNLISTED_PRIVATE_VALUE", "HTTP_PROXY"];
  const source = Object.freeze({ NODE_ENV: "test", HOME: "/owned home/工具", PATH: "/usr/bin:/bin", LANG: "C", ...Object.fromEntries(privateKeys.map((key) => [platform === "win32" ? key.toLowerCase() : key, "owned-synthetic-value"])), ...(platform === "win32" ? { SystemRoot: process.env.SystemRoot ?? "C:\\Windows" } : {}) }) as NodeJS.ProcessEnv;
  const before = { ...source };
  for (const observation of await observe(platform, source)) {
    const keys = observation.keys.map((key) => platform === "win32" ? key.toUpperCase() : key);
    for (const key of privateKeys) assert.equal(keys.includes(key), false, key);
    assert.equal(observation.home, "/owned home/工具"); assert.ok(observation.path); assert.ok(observation.prefix);
  }
  assert.deepEqual({ ...source }, before);
});

test("managed Windows probe normalizes allowed OS environment names", async () => {
  const source = Object.freeze({ NODE_ENV: "test", hOmE: "/owned home/工具", pAtH: "/usr/bin:/bin", lAnG: "C", sYsTeMrOoT: process.env.SystemRoot ?? "C:\\Windows" }) as NodeJS.ProcessEnv;
  for (const observation of await observe("win32", source)) { assert.equal(observation.home, "/owned home/工具"); assert.ok(observation.keys.includes("SystemRoot")); assert.equal(observation.keys.includes("hOmE"), false); }
});
test("managed Windows probe refuses conflicting allowed aliases before spawn", async () => {
  let calls = 0;
  const result = await harness("win32")({ platform: "win32", architecture: "x64", home: "C:\\owned-home", env: { HOME: "/owned-a", home: "/owned-b", PATH: "/usr/bin:/bin" }, exec: async () => { calls++; return { stdout: `v${MANAGED_NODE_VERSION}`, stderr: "" }; } });
  assert.equal(result.status, "unusable"); assert.equal(calls, 0);
});

test("managed Windows probe refuses conflicting raw PATH aliases before spawn", async () => {
  let calls = 0;
  const result = await harness("win32")({ platform: "win32", architecture: "x64", home: "C:\\owned-home", env: { PATH: "/owned-a", Path: "/owned-b" }, exec: async () => { calls++; return { stdout: `v${MANAGED_NODE_VERSION}`, stderr: "" }; } });
  assert.equal(result.status, "unusable"); assert.equal(calls, 0);
});
test("managed Windows probe accepts equal raw PATH aliases without mutating input", async () => {
  const source = Object.freeze({ NODE_ENV: "test", HOME: "/owned-home", PATH: "/usr/bin:/bin", Path: "/usr/bin:/bin" }) as NodeJS.ProcessEnv;
  const before = { ...source };
  for (const observation of await observe("win32", source)) { assert.ok(observation.path.endsWith("/usr/bin:/bin")); assert.equal(observation.keys.includes("Path"), false); }
  assert.deepEqual({ ...source }, before);
});
