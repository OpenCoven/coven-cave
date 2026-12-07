// Actual module/parser and bounded output helper; no Grok CLI or credentials.
import assert from "node:assert/strict";
import { EventEmitter, getEventListeners } from "node:events";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { test } from "node:test";
import ts from "typescript";
import { transformSync } from "esbuild";
import { BoundedProcessOutput } from "../process-execution.ts";
const parserSource = readFileSync(new URL("../grok-build.ts", import.meta.url), "utf8");
const parserAst = ts.createSourceFile("parser.ts", parserSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const parser = parserAst.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "parseGrokModels"); assert.ok(parser);
const parserModule = { exports: {} as { parseGrokModels: (text: string) => unknown } };
runInContext(transformSync(parser.getText(parserAst), { loader: "ts", format: "cjs" }).code, createContext({ module: parserModule, exports: parserModule.exports }));
const moduleCode = transformSync(readFileSync(new URL("./grok-models.ts", import.meta.url), "utf8"), { loader: "ts", format: "cjs" }).code;
const table = "Default model: grok-4.5\n\nAvailable models:\n  * grok-4.5 (default)\n";
function harness(timeoutMs?: number, beforeStart?: (child: EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: (signal: string) => boolean }) => void, signal?: AbortSignal, hooks: { binary?: () => void; env?: () => void; spawn?: () => void; clockAt?: { start?: number; binary?: number; env?: number; spawn?: number } } = {}) {
  const signals: string[] = []; let elapsed = hooks.clockAt?.start ?? 0, spawns = 0, envs = 0, binaries = 0;
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: (signal: string) => { signals.push(signal); return true; } });
  beforeStart?.(child);
  const timers = new Set<object>(); const timerDelays: number[] = [];
  const modules: Record<string, unknown> = {
    "node:child_process": { spawn: () => { spawns++; elapsed = hooks.clockAt?.spawn ?? elapsed; hooks.spawn?.(); return child; } },
    "@/lib/grok-bin": { grokBin: () => { binaries++; elapsed = hooks.clockAt?.binary ?? elapsed; hooks.binary?.(); return "owned tool 工具"; }, grokLaunchCommandForBinary: (command: string) => ({ command, fixedArgs: [] }) },
    "@/lib/harness-spawn-env": { harnessSpawnEnv: () => { envs++; elapsed = hooks.clockAt?.env ?? elapsed; hooks.env?.(); return { FIXTURE_SCOPE: "owned" }; } },
    "@/lib/grok-build": parserModule.exports,
    "../process-execution.ts": { BoundedProcessOutput },
  };
  const module = { exports: {} as { listGrokModels: (id: string, options: { timeoutMs?: number; signal?: AbortSignal }) => Promise<Array<{ id: string; label: string }>> } };
  runInContext(moduleCode, createContext({ module, exports: module.exports, Buffer, TextDecoder, performance: { now: () => elapsed }, require: (name: string) => { assert.ok(name in modules, `unexpected import ${name}`); return modules[name]; }, setTimeout: (_callback: () => void, delay: number) => { timerDelays.push(delay); const timer = {}; timers.add(timer); return timer; }, clearTimeout: (timer: object) => timers.delete(timer) }));
  const pending = module.exports.listGrokModels("owned", { timeoutMs, signal });
  return { child, pending, signals, spawns: () => spawns, envs: () => envs, binaries: () => binaries, elapsed: (ms: number) => { elapsed = ms; }, close: (code = 0) => child.emit("close", code), timers, timerDelays };
}

test("Grok inventory rejects invalid timers before environment or spawn admission", async () => {
  for (const timeoutMs of [0, -1, NaN, Infinity, 2_147_483_648, 1.5]) {
    const h = harness(timeoutMs); h.child.stdout.emit("data", Buffer.from(table)); h.close();
    assert.equal((await h.pending).length, 0); assert.equal(h.spawns(), 0); assert.equal(h.envs(), 0); assert.equal(h.binaries(), 0);
  }
});
test("Grok inventory refuses late successful close before timeout dispatch", async () => {
  const h = harness(); h.child.stdout.emit("data", Buffer.from(table)); h.elapsed(2_500); h.close();
  assert.equal((await h.pending).length, 0); assert.equal(h.signals.length, 0); assert.equal(h.timers.size, 0);
});
test("Grok inventory preserves a split UTF8 model token", async () => {
  const h = harness(); const text = "Default model: grok-工具\n\nAvailable models:\n  * grok-工具 (default)\n";
  const bytes = Buffer.from(text), split = Buffer.byteLength("Default model: grok-") + 1;
  h.child.stdout.emit("data", bytes.subarray(0, split)); h.child.stdout.emit("data", bytes.subarray(split)); h.close();
  assert.equal(JSON.stringify(await h.pending), JSON.stringify([{ id: "grok-工具", label: "grok-工具 (default)" }]));
});
test("Grok inventory never assembles a model ID across separate streams", async () => {
  const h = harness(); h.child.stdout.emit("data", Buffer.from("Default model: grok-")); h.child.stderr.emit("data", Buffer.from("fabricated\n")); h.close();
  assert.equal((await h.pending).some((model) => model.id === "grok-fabricated"), false);
  const splitLabel = harness(); splitLabel.child.stdout.emit("data", Buffer.from("Default model:")); splitLabel.child.stderr.emit("data", Buffer.from("grok-fabricated\n")); splitLabel.close();
  assert.equal((await splitLabel.pending).some((model) => model.id === "grok-fabricated"), false);
});
test("Grok inventory preserves a complete catalog written only to stderr", async () => {
  const h = harness(); h.child.stderr.emit("data", Buffer.from(table)); h.close();
  assert.equal(JSON.stringify(await h.pending), JSON.stringify([{ id: "grok-4.5", label: "grok-4.5 (default)" }]));
});
test("Grok inventory accepts the exact combined raw output budget", async () => {
  const h = harness(); h.child.stderr.emit("data", Buffer.alloc(64 * 1024 - Buffer.byteLength(table), 0x0a)); h.child.stdout.emit("data", Buffer.from(table)); h.close();
  assert.equal((await h.pending)[0]?.id, "grok-4.5"); assert.equal(h.timers.size, 0);
});
test("Grok inventory refuses a raw stderr overflow before a later catalog", async () => {
  const h = harness(); h.child.stderr.emit("data", Buffer.alloc(64 * 1024 + 1, 0x61)); h.child.stdout.emit("data", Buffer.from(table)); h.close();
  assert.equal((await h.pending).length, 0); assert.deepEqual(h.signals, ["SIGTERM"]); assert.equal(h.timers.size, 0);
});

test("Grok inventory refuses decoded truncation instead of returning a partial catalog", async () => {
  const h = harness(); h.child.stdout.emit("data", Buffer.alloc(24_000, 0xff)); h.child.stdout.emit("data", Buffer.from(table)); h.close();
  assert.equal((await h.pending).length, 0); assert.equal(h.timers.size, 0);
});

for (const channel of ["stdout", "stderr", "process"] as const) {
  test(`Grok consumes repeated ${channel} errors while pending`, async () => {
    const h = harness();
    const target = channel === "process" ? h.child : h.child[channel];
    for (let n = 0; n < 2; n++) assert.doesNotThrow(() => target.emit("error", new Error("owned IO error")));
    h.child.stdout.emit("data", Buffer.from(table)); h.close();
    assert.equal((await h.pending).length, 0);
    assert.deepEqual(h.signals, ["SIGTERM"]);
    assert.equal(h.timers.size, 0);
  });
  test(`Grok consumes late ${channel} errors after valid completion`, async () => {
    const h = harness(); h.child.stdout.emit("data", Buffer.from(table)); h.close();
    assert.equal((await h.pending)[0]?.id, "grok-4.5");
    const target = channel === "process" ? h.child : h.child[channel];
    for (let n = 0; n < 2; n++) assert.doesNotThrow(() => target.emit("error", new Error("owned late IO error")));
    assert.deepEqual(h.signals, []);
  });
}
for (const channel of ["stdout", "stderr"] as const) {
  test(`Grok installs error handling before ${channel} starts flowing`, async () => {
    const h = harness(undefined, (child) => {
      const stream = child[channel], original = stream.on;
      stream.on = function (event, listener) {
        const result = original.call(this, event, listener);
        if (event === "data") this.emit("error", new Error("owned stream-start error"));
        return result;
      };
    });
    h.close();
    assert.equal((await h.pending).length, 0);
    assert.deepEqual(h.signals, ["SIGTERM"]);
    assert.equal(h.timers.size, 0);
  });
}

test("Grok settles an IO failure before synchronous close from TERM", async () => {
  const h = harness(undefined, (child) => {
    const kill = child.kill;
    child.kill = (signal) => { kill(signal); child.emit("close", 0); return true; };
  });
  h.child.stdout.emit("data", Buffer.from(table));
  h.child.stderr.emit("error", new Error("owned failure before close"));
  assert.equal((await h.pending).length, 0);
  assert.deepEqual(h.signals, ["SIGTERM"]);
  assert.equal(h.timers.size, 0);
});

for (const stage of ["pre-abort", "binary", "env", "spawn", "active"] as const) {
  test(`Grok refuses caller cancellation at ${stage}`, async () => {
    const controller = new AbortController();
    if (stage === "pre-abort") controller.abort();
    const hooks = stage === "binary" || stage === "env" || stage === "spawn"
      ? { [stage]: () => controller.abort() } : {};
    const h = harness(undefined, undefined, controller.signal, hooks);
    if (stage === "active") controller.abort();
    h.child.stdout.emit("data", Buffer.from(table)); h.close();
    assert.equal((await h.pending).length, 0, "cancelled discovery must not publish a catalog");
    assert.equal(h.spawns(), stage === "spawn" || stage === "active" ? 1 : 0);
    assert.equal(h.envs(), stage === "pre-abort" || stage === "binary" ? 0 : 1);
    assert.deepEqual(h.signals, stage === "spawn" || stage === "active" ? ["SIGTERM"] : []);
    assert.equal(h.timers.size, 0);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  });
}
test("Grok removes caller cancellation after valid completion", async () => {
  const controller = new AbortController();
  const h = harness(undefined, undefined, controller.signal);
  assert.equal(getEventListeners(controller.signal, "abort").length, 1);
  h.child.stdout.emit("data", Buffer.from(table)); h.close();
  assert.equal((await h.pending)[0]?.id, "grok-4.5");
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  controller.abort();
  assert.deepEqual(h.signals, []);
});

for (const stage of ["binary", "env", "spawn"] as const) {
  test(`Grok counts ${stage} time against the discovery deadline`, async () => {
    const h = harness(100, undefined, undefined, { clockAt: { [stage]: 100 } });
    h.child.stdout.emit("data", Buffer.from(table)); h.close();
    assert.equal((await h.pending).length, 0);
    assert.equal(h.spawns(), stage === "spawn" ? 1 : 0);
    assert.equal(h.envs(), stage === "binary" ? 0 : 1);
    assert.deepEqual(h.signals, stage === "spawn" ? ["SIGTERM"] : []);
    assert.equal(h.timers.size, 0);
  });
}
test("Grok arms only the remaining deadline and preserves on-time completion", async () => {
  const h = harness(100, undefined, undefined, { clockAt: { spawn: 75 } });
  assert.deepEqual(h.timerDelays, [25]);
  h.elapsed(99); h.child.stdout.emit("data", Buffer.from(table)); h.close();
  assert.equal((await h.pending)[0]?.id, "grok-4.5");
  assert.equal(h.timers.size, 0);
});
test("Grok clamps a remaining timer at the supported maximum after long uptime", async () => {
  const h = harness(2_147_483_647, undefined, undefined, { clockAt: { start: 3_000_000_000.1 } });
  assert.deepEqual(h.timerDelays, [2_147_483_647]);
  h.child.stdout.emit("data", Buffer.from(table)); h.close();
  assert.equal((await h.pending)[0]?.id, "grok-4.5");
});

for (const channel of ["stdout", "stderr"] as const) {
  for (const [name, bytes, incomplete] of [
    ["invalid lead", [0xff], false], ["overlong", [0xc0, 0xaf], false],
    ["invalid continuation", [0xe2, 0x28, 0xa1], false], ["surrogate", [0xed, 0xa0, 0x80], false],
    ["out of range", [0xf4, 0x90, 0x80, 0x80], false], ["incomplete tail", [0xe2, 0x82], true],
  ] as const) {
    test(`Grok refuses ${channel} ${name} UTF8 rather than fabricating a model ID`, async () => {
      const h = harness();
      h.child[channel].emit("data", Buffer.from("Default model: grok-"));
      for (const byte of bytes) h.child[channel].emit("data", Buffer.from([byte]));
      if (!incomplete) h.child[channel].emit("data", Buffer.from("\n"));
      h.close();
      assert.equal((await h.pending).length, 0);
      assert.deepEqual(h.signals, incomplete ? [] : ["SIGTERM"]);
      assert.equal(h.timers.size, 0);
    });
  }
}
test("Grok preserves a genuine UTF8 replacement character rather than rejecting its text", async () => {
  const h = harness(); h.child.stdout.emit("data", Buffer.from("Default model: grok-�\n")); h.close();
  assert.equal((await h.pending)[0]?.id, "grok-�");
});
test("Grok preserves split UTF8 written only to stderr", async () => {
  const h = harness();
  for (const byte of Buffer.from("Default model: grok-工具\n")) h.child.stderr.emit("data", Buffer.from([byte]));
  h.close(); assert.equal((await h.pending)[0]?.id, "grok-工具");
});

test("Grok does not complete a UTF8 sequence with bytes from another stream", async () => {
  const h = harness();
  h.child.stdout.emit("data", Buffer.concat([Buffer.from("Default model: grok-"), Buffer.from([0xe5])]));
  h.child.stderr.emit("data", Buffer.from([0xb7, 0xa5])); h.close();
  assert.equal((await h.pending).length, 0); assert.deepEqual(h.signals, ["SIGTERM"]);
});
test("Grok keeps simultaneous valid partial UTF8 sequences independent", async () => {
  const h = harness(), prefix = "Default model: grok-";
  const out = Buffer.from(prefix + "工\n"), err = Buffer.from(prefix + "具\n"), split = Buffer.byteLength(prefix) + 1;
  h.child.stdout.emit("data", out.subarray(0, split)); h.child.stderr.emit("data", err.subarray(0, split));
  h.child.stdout.emit("data", out.subarray(split)); h.child.stderr.emit("data", err.subarray(split)); h.close();
  assert.deepEqual(Array.from(await h.pending, model => model.id), ["grok-工", "grok-具"]);
});

for (const channel of ["stdout", "stderr"] as const) {
  for (const [name, control] of [["cross-line default", "\n"], ["NUL", "\u0000"], ["BEL", "\u0007"], ["backspace", "\u0008"], ["DEL", "\u007f"], ["C1 NEL", "\u0085"]] as const) {
    test(`Grok refuses ${channel} ${name} model-token fabrication`, async () => {
      const h = harness();
      const text = name === "cross-line default" ? "Default model:\nnot-a-model\n"
        : `Default model: grok-${control}bad\n\nAvailable models:\n  * grok-${control}bad (default)\n`;
      h.child[channel].emit("data", Buffer.from(text)); h.close();
      assert.equal((await h.pending).length, 0); assert.deepEqual(h.signals, []);
    });
  }
}
test("Grok preserves colored valid catalog output", async () => {
  const h = harness();
  h.child.stdout.emit("data", Buffer.from("Default model: \u001b[32mgrok-valid\u001b[0m\n\nAvailable models:\n  * \u001b[32mgrok-valid\u001b[0m (default)\n")); h.close();
  assert.equal((await h.pending)[0]?.id, "grok-valid");
});
test("Grok preserves horizontal tabs and CRLF catalog lines", async () => {
  const h = harness(); h.child.stdout.emit("data", Buffer.from("Default model:\tgrok-valid\t\r\n\r\nAvailable models:\r\n\t*\tgrok-valid (default)\r\n")); h.close();
  assert.equal((await h.pending)[0]?.id, "grok-valid");
});
