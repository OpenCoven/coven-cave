// Actual helper code; every PID/group and signal is synthetic. Never signals the host.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { createContext, runInContext } from "node:vm";
import { test } from "node:test";
import { transformSync } from "esbuild";

const code = transformSync(readFileSync(new URL("./process-execution.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;

async function observeCleanup(t: { diagnostic(message: string): void }, exitDuringGrace: boolean, exitBeforeCallback = false) {
  const original = Object.assign(new EventEmitter(), { pid: 424242, exitCode: exitDuringGrace || exitBeforeCallback ? null as number | null : 0, signalCode: null });
  let replacementAlive = true;
  const delivered: Array<{ pid: number; signal: string; generation: string }> = [];
  const module = { exports: {} as { terminateProcessTree(child: unknown): Promise<boolean> } };
  runInContext(code, createContext({ module, exports: module.exports, Buffer, setTimeout, clearTimeout, queueMicrotask,
    process: { platform: "darwin", env: {}, kill(pid: number, signal: string | number) {
      assert.equal(pid, -original.pid);
      if (signal === 0) {
        if (!replacementAlive) throw Object.assign(new Error("Synthetic group absent"), { code: "ESRCH" });
        return;
      }
      if (exitDuringGrace && signal === "SIGTERM") {
        delivered.push({ pid, signal: String(signal), generation: "original" });
        queueMicrotask(() => { original.exitCode = 0; original.emit("close", 0); });
        return;
      }
      delivered.push({ pid, signal: String(signal), generation: "replacement" });
      replacementAlive = false;
      if (exitBeforeCallback) queueMicrotask(() => { original.exitCode = 0; original.emit("close", 0); });
    } },
    require(name: string) {
      if (name === "node:child_process") return { spawn() { throw new Error("No host process launch authorized"); } };
      if (name === "node:path") return path;
      if (name === "node:string_decoder") return { StringDecoder };
      if (name === "./ansi.ts") return { stripAnsi: (value: string) => value };
      if (name === "./secret-redaction.ts") return { redactSecretText: (value: string) => value };
      throw new Error(`unexpected import ${name}`);
    },
  }));
  const result = await module.exports.terminateProcessTree(original);
  t.diagnostic(JSON.stringify({ result, delivered, replacementAlive, scope: "Synthetic reused group, no host PID observed or signalled" }));
  assert.deepEqual(delivered.filter(({ generation }) => generation === "replacement"), [], "An exited ChildProcess PID is not an owned group lifetime receipt");
  assert.equal(result, false, "Unproven cleanup identity must not count as success");
}

test("POSIX cleanup cannot signal a replacement group after its root exited", async (t) => {
  await observeCleanup(t, false);
});

test("POSIX cleanup cannot escalate into a replacement group after root exit during grace", async (t) => {
  await observeCleanup(t, true);
});

test("POSIX cleanup cannot trust stale live fields before the root exit callback", async (t) => {
  await observeCleanup(t, false, true);
});

test("POSIX cleanup polling expires despite a backward wall-clock adjustment", async () => {
  const child = Object.assign(new EventEmitter(), { pid: 424242, exitCode: null, signalCode: null });
  let wallReads = 0, monotonic = 0, timers = 0;
  const module = { exports: {} as { terminateProcessTree(child: unknown, options: { graceMs: number }): Promise<boolean> } };
  runInContext(code, createContext({ module, exports: module.exports, Buffer,
    Date: { now() { return ++wallReads === 1 ? 1000 : 0; } },
    performance: { now() { monotonic += 5; return monotonic; } },
    setTimeout(callback: () => void) {
      if (++timers > 4) throw new Error("Backward wall clock exceeded the finite synthetic polling budget");
      queueMicrotask(callback); return timers;
    },
    clearTimeout() {},
    process: { platform: "darwin", env: {}, kill() { /* Synthetic owned group stays live. */ } },
    require(name: string) {
      if (name === "node:child_process") return { spawn() { throw new Error("Host launch forbidden"); } };
      if (name === "node:path") return path;
      if (name === "node:string_decoder") return { StringDecoder };
      if (name === "./ansi.ts") return { stripAnsi: (value: string) => value };
      if (name === "./secret-redaction.ts") return { redactSecretText: (value: string) => value };
      throw new Error(`unexpected import ${name}`);
    },
  }));
  assert.equal(await module.exports.terminateProcessTree(child, { graceMs: 20 }), false);
  assert.equal(wallReads, 0, "Cleanup deadlines must not depend on wall-clock adjustments");
  assert.ok(timers > 1 && timers <= 4, "Exercise polling while keeping a finite budget");
});

for (const pid of [0, 1, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31, null, "9"]) test(`POSIX cleanup rejects invalid group selector ${String(pid)}`, async () => {
  const delivered: Array<{ pid: number; signal: unknown }> = [];
  const child = Object.assign(new EventEmitter(), { pid, exitCode: null, signalCode: null });
  const module = { exports: {} as { terminateProcessTree(child: unknown): Promise<boolean> } };
  runInContext(code, createContext({ module, exports: module.exports, Buffer, setTimeout, clearTimeout, performance,
    process: { platform: "darwin", env: {}, kill(target: number, signal: unknown) { delivered.push({ pid: target, signal }); throw Object.assign(new Error("owned absent group"), { code: "ESRCH" }); } },
    require(name: string) {
      if (name === "node:child_process") return { spawn() { throw new Error("Host launch forbidden"); } };
      if (name === "node:path") return path;
      if (name === "node:string_decoder") return { StringDecoder };
      if (name === "./ansi.ts") return { stripAnsi: (value: string) => value };
      if (name === "./secret-redaction.ts") return { redactSecretText: (value: string) => value };
      throw new Error(`unexpected import ${name}`);
    },
  }));
  assert.equal(await module.exports.terminateProcessTree(child), false); assert.deepEqual(delivered, []);
});
