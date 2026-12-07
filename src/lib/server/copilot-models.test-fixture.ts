// Actual inventory/query/decoder; fake provider IO only, no host child or env lookup.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createContext, runInContext } from "node:vm";
import { transformSync } from "esbuild";
import { normalizeCopilotModels } from "../copilot-models.ts";
export type CopilotFixtureChild = EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: (signal?: NodeJS.Signals) => boolean };
const code = transformSync(readFileSync(new URL("./copilot-models.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
const forbidden = () => { throw new Error("Host spawn/env/launch forbidden"); };
export function copilotModelHarness(options: {
  monotonicNow?: () => number;
  beforeSpawn?: () => void;
  onChild?: (child: CopilotFixtureChild) => void;
  beforeResponse?: (method: string) => void;
  deliverResponse?: (method: string, deliver: () => void) => void;
  afterParse?: (value: unknown) => void;
  afterStringify?: (value: unknown) => void;
  afterNormalize?: () => void;
  cacheNow?: () => number;
  mapConstructor?: typeof Map;
} = {}) {
  const calls = { warm: 0, env: 0, resolve: 0, spawn: 0 }, timers: number[] = [], methods: string[] = [], signals: Array<NodeJS.Signals | undefined> = [];
  const children: CopilotFixtureChild[] = [];
  const dependencies: Record<string, unknown> = {
    warmSpawnPath: async () => { calls.warm++; }, scopedEnv: () => { calls.env++; return { PATH: "/owned-fixture" }; }, now: () => options.cacheNow?.() ?? 0,
    resolveRuntimeLaunch: async (_name: string, options: { spawnEnv: () => unknown }) => { calls.resolve++; return { command: "/owned-fixture/node", fixedArgs: ["owned.js"], env: options.spawnEnv(), availability: { state: "ready" } }; },
    spawnImpl: () => {
      calls.spawn++; options.beforeSpawn?.(); const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: (signal?: NodeJS.Signals) => { signals.push(signal); return true; } });
      children.push(child); options.onChild?.(child);
      child.stdin.on("data", (bytes: Buffer) => {
        const request = JSON.parse(bytes.subarray(bytes.indexOf("\r\n\r\n") + 4).toString());
        methods.push(request.method);
        const body = Buffer.from(JSON.stringify({ id: request.id, result: request.method === "models.list" ? { models: [{ id: "owned", name: "Owned" }] } : {} }));
        const response = Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`), body]);
        queueMicrotask(() => { const deliver = () => { options.beforeResponse?.(request.method); child.stdout.write(response); }; if (options.deliverResponse) options.deliverResponse(request.method, deliver); else deliver(); });
      }); return child;
    },
  };
  const mocks: Record<string, unknown> = {
    "node:child_process": { spawn: forbidden }, "node:crypto": { createHash }, "../copilot-models.ts": { normalizeCopilotModels: (value: unknown) => { const models = normalizeCopilotModels(value); options.afterNormalize?.(); return models; } },
    "../copilot-stream.ts": { copilotStreamSpec: () => ({ executable: "owned-fixture" }) },
    "../harness-spawn-env.ts": { harnessSpawnEnv: forbidden, warmHarnessSpawnPath: forbidden }, "./copilot-runtime-launch.ts": { resolveCopilotRuntimeLaunch: forbidden },
  };
  const module = { exports: {} as { listCopilotModelInventory(id: string, deps: Record<string, unknown>): Promise<{ models: Array<{ id: string }>; provenance: string }> } };
  runInContext(code, createContext({ module, exports: module.exports, Buffer, TextDecoder, JSON: { stringify(value: unknown) { const text = JSON.stringify(value); options.afterStringify?.(value); return text; }, parse(text: string) { const value = JSON.parse(text); options.afterParse?.(value); return value; } }, performance: { now: () => options.monotonicNow?.() ?? 0 }, Map: options.mapConstructor ?? Map, setTimeout(_callback: () => void, milliseconds: number) { timers.push(milliseconds); return { unref() {} }; }, clearTimeout() {}, require(name: string) { assert.ok(Object.hasOwn(mocks, name), name); return mocks[name]; } }));
  return { calls, timers, methods, signals, children, dependencies, list: () => module.exports.listCopilotModelInventory("owned", dependencies) };
}
