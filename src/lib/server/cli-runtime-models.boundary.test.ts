// Existing private query, real framing/decoder, controlled child and clocks.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { TextDecoder } from "node:util";
import { PassThrough } from "node:stream";
import { createContext, runInContext } from "node:vm";
import { test } from "node:test";
import ts from "typescript";
import { transformSync } from "esbuild";
const source = readFileSync(new URL("./cli-runtime-models.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("query.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const nodes = ast.statements.filter((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && ["record", "query"].includes(node.name?.text ?? ""));
assert.equal(nodes.length, 2);
const code = transformSync(nodes.map((node) => node.getText(ast)).join("\n") + "\nexports.query=query;", { loader: "ts", format: "cjs" }).code;
type Model = { id: string };
type Options = { timeoutMs?: number; maxBytes?: number; spawnImpl?: unknown };
const initFrame = '{"id":1,"result":{}}\n';
const modelsFrame = '{"id":2,"result":{"data":[{"model":"fixture"}],"nextCursor":null}}\n';
type FixtureChild = EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; kill: (signal: string) => boolean };
function harness(options: Options = {}, beforeStart?: (child: FixtureChild) => void, clock: { start?: number; spawn?: number; stringify?: number; normalize?: number; remaining?: () => number } = {}) {
  const signals: string[] = []; const writes: unknown[] = []; let elapsed = clock.start ?? 0, spawns = 0;
  const timers = new Set<object>(); const timerDelays: number[] = [];
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: (signal: string) => { signals.push(signal); return true; } });
  child.stdin.on("data", (chunk) => writes.push(JSON.parse(String(chunk))));
  beforeStart?.(child);
  const dependencies = { ...options, spawnImpl: () => { spawns++; elapsed = clock.spawn ?? elapsed; return child; } };
  const module = { exports: {} as { query: (runtime: string, launch: object, env: object, dependencies: Options, remainingMs?: () => number) => Promise<Model[] | null> } };
  runInContext(code, createContext({ module, exports: module.exports, Buffer, TextDecoder, JSON: { parse: JSON.parse, stringify(value: unknown) { const result = JSON.stringify(value); elapsed = clock.stringify ?? elapsed; return result; } }, performance: { now: () => elapsed }, normalizeCliRuntimeModels: (_runtime: string, rows: Array<{ model: string }>) => { elapsed = clock.normalize ?? elapsed; return rows.map((row) => ({ id: row.model })); }, setTimeout: (_callback: () => void, delay: number) => { timerDelays.push(delay); const timer = { unref() {} }; timers.add(timer); return timer; }, clearTimeout: (timer: object) => timers.delete(timer) }));
  let settled = false;
  const pending = module.exports.query("codex", { command: "owned-fixture", args: [] }, {}, dependencies, clock.remaining).then((value) => { settled = true; return value; });
  return { child, pending, dependencies, signals, writes, timers, timerDelays, spawns: () => spawns, settled: () => settled, elapsed: (ms: number) => { elapsed = ms; }, succeed: () => { child.stdout.write(initFrame); child.stdout.write(modelsFrame); }, close: () => child.emit("close", 0) };
}
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

test("CLI inventory counts discarded stderr against the output budget", async () => {
  const h = harness({ maxBytes: 256 }); h.child.stderr.write(Buffer.alloc(257)); h.succeed();
  try { assert.equal(await h.pending, null); }
  finally { h.close(); }
});

test("CLI inventory uses a combined stdout and stderr budget", async () => {
  const h = harness({ maxBytes: 128 }); h.child.stderr.write(Buffer.alloc(80)); h.succeed();
  try { assert.equal(await h.pending, null); }
  finally { h.close(); }
});

test("CLI inventory bounds decoded UTF8 before retaining an expanded frame", async () => {
  const h = harness({ maxBytes: 128 }); h.child.stdout.write(Buffer.alloc(45, 0xff)); await turn(); const prompt = h.settled(); h.close();
  assert.equal(await h.pending, null); assert.equal(prompt, true);
});

test("CLI inventory refuses a protocol success after its elapsed deadline", async () => {
  const h = harness(); h.elapsed(8_000); h.succeed();
  try { assert.equal(await h.pending, null); }
  finally { h.close(); }
});

test("CLI inventory refuses invalid timers before process admission", async () => {
  for (const timeoutMs of [0, -1, NaN, Infinity, 2_147_483_648, 1.5]) {
    const h = harness({ timeoutMs }); h.succeed();
    try { assert.equal(await h.pending, null); assert.equal(h.spawns(), 0); }
    finally { h.close(); }
  }
});

test("CLI inventory refuses invalid output budgets before process admission", async () => {
  for (const maxBytes of [0, -1, NaN, Infinity, 1.5]) {
    const h = harness({ maxBytes }); h.succeed();
    try { assert.equal(await h.pending, null); assert.equal(h.spawns(), 0); }
    finally { h.close(); }
  }
});

test("CLI inventory snapshots its admitted output budget", async () => {
  const h = harness({ maxBytes: 256 }); h.dependencies.maxBytes = Infinity; h.child.stdout.write(Buffer.alloc(257, 0x61)); await turn(); const prompt = h.settled(); h.close();
  assert.equal(await h.pending, null); assert.equal(prompt, true);
});

test("CLI inventory preserves a success at the exact combined byte budget", async () => {
  const h = harness({ maxBytes: 128 }); h.child.stderr.write(Buffer.alloc(128 - Buffer.byteLength(initFrame + modelsFrame))); h.succeed();
  try { assert.equal(JSON.stringify(await h.pending), JSON.stringify([{ id: "fixture" }])); assert.equal(h.spawns(), 1); assert.deepEqual(h.writes.map((request) => (request as { method: string }).method), ["initialize", "initialized", "model/list"]); }
  finally { h.close(); }
});

for (const channel of ["stdin", "stdout", "stderr", "process"] as const) {
  test(`CLI inventory consumes repeated ${channel} errors while pending`, async () => {
    const h = harness(), target = channel === "process" ? h.child : h.child[channel];
    for (let n = 0; n < 2; n++) assert.doesNotThrow(() => target.emit("error", new Error("owned IO failure")));
    h.succeed(); assert.equal(await h.pending, null);
    assert.deepEqual(h.signals, ["SIGTERM"]); h.close(); assert.equal(h.timers.size, 0);
  });
  test(`CLI inventory consumes late ${channel} errors and preserves valid results`, async () => {
    const h = harness(); h.succeed();
    assert.equal(JSON.stringify(await h.pending), JSON.stringify([{ id: "fixture" }]));
    const target = channel === "process" ? h.child : h.child[channel];
    for (let n = 0; n < 2; n++) assert.doesNotThrow(() => target.emit("error", new Error("owned late IO failure")));
    assert.deepEqual(h.signals, ["SIGTERM"]); h.close(); assert.equal(h.timers.size, 0);
  });
}
for (const channel of ["stdout", "stderr"] as const) {
  test(`CLI inventory installs ${channel} errors before stream flow`, async () => {
    const h = harness({}, child => {
      const stream = child[channel], original = stream.on;
      stream.on = function (event, listener) { const value = original.call(this, event, listener); if (event === "data") this.emit("error", new Error("owned flow-start failure")); return value; };
    });
    assert.equal(await h.pending, null); assert.deepEqual(h.signals, ["SIGTERM"]);
    assert.equal(h.writes.length, 0); h.close(); assert.equal(h.timers.size, 0);
  });
}
for (const stage of ["stdin-end", "term"] as const) {
  test(`CLI inventory retires termination after synchronous close from ${stage}`, async () => {
    const h = harness({}, child => {
      if (stage === "stdin-end") {
        const end = child.stdin.end.bind(child.stdin);
        child.stdin.end = function () { const value = end(); child.emit("close", 0); return value; };
      } else { const original = child.kill; child.kill = signal => { const value = original(signal); child.emit("close", 0); return value; }; }
    });
    h.succeed(); assert.equal(JSON.stringify(await h.pending), JSON.stringify([{ id: "fixture" }]));
    assert.deepEqual(h.signals, stage === "term" ? ["SIGTERM"] : []); assert.equal(h.timers.size, 0);
  });
}
test("CLI inventory observes close during a stream-start failure before escalation", async () => {
  const h = harness({}, child => {
    const kill = child.kill; child.kill = signal => { const value = kill(signal); child.emit("close", 0); return value; };
    const original = child.stdout.on;
    child.stdout.on = function (event, listener) { const value = original.call(this, event, listener); if (event === "data") this.emit("error", new Error("owned start failure")); return value; };
  });
  assert.equal(await h.pending, null); assert.deepEqual(h.signals, ["SIGTERM"]); assert.equal(h.timers.size, 0);
});

test("CLI inventory still attempts TERM when ending stdin throws", async () => {
  const h = harness({}, child => { child.stdin.end = () => { throw new Error("owned stdin end failure"); }; });
  h.succeed(); assert.equal(JSON.stringify(await h.pending), JSON.stringify([{ id: "fixture" }]));
  assert.deepEqual(h.signals, ["SIGTERM"]); h.close(); assert.equal(h.timers.size, 0);
});

for (const [name, invalid] of [["invalid lead", [0xff]], ["overlong", [0xc0, 0xaf]], ["invalid continuation", [0xe2, 0x28, 0xa1]], ["surrogate", [0xed, 0xa0, 0x80]], ["out of range", [0xf4, 0x90, 0x80, 0x80]], ["incomplete before quote", [0xe2, 0x82]]] as const) {
  test(`CLI inventory refuses ${name} UTF8 in a model response`, async () => {
    const h = harness(); h.child.stdout.write(initFrame);
    h.child.stdout.write(Buffer.concat([Buffer.from('{"id":2,"result":{"data":[{"model":"fixture","displayName":"Owned'), Buffer.from(invalid), Buffer.from('"}],"nextCursor":null}}\n')]));
    assert.equal(await h.pending, null); assert.deepEqual(h.signals, ["SIGTERM"]); h.close();
  });
}
test("CLI inventory preserves split UTF8 in a valid model response", async () => {
  const h = harness(); h.child.stdout.write(initFrame);
  for (const byte of Buffer.from('{"id":2,"result":{"data":[{"model":"fixture","displayName":"Owned 工具"}],"nextCursor":null}}\n')) h.child.stdout.write(Buffer.from([byte]));
  assert.equal(JSON.stringify(await h.pending), JSON.stringify([{ id: "fixture" }])); h.close();
});
test("CLI inventory preserves valid replacement-character encoding", async () => {
  const h = harness(); h.child.stdout.write(initFrame); h.child.stdout.write('{"id":2,"result":{"data":[{"model":"fixture","displayName":"Owned �"}],"nextCursor":null}}\n');
  assert.equal(JSON.stringify(await h.pending), JSON.stringify([{ id: "fixture" }])); h.close();
});
test("CLI inventory keeps discarded non-UTF8 stderr byte-accounted without parsing it", async () => {
  const h = harness(); h.child.stderr.write(Buffer.from([0xff, 0xc0])); h.succeed();
  assert.equal(JSON.stringify(await h.pending), JSON.stringify([{ id: "fixture" }])); h.close();
});

test("CLI query counts spawn time before accepting a response", async () => {
  const h = harness({}, undefined, { spawn: 8000 }); h.succeed();
  assert.equal(await h.pending, null); assert.equal(h.writes.length, 0); assert.deepEqual(h.signals, ["SIGTERM"]); h.close();
});
test("CLI query arms only the remaining timer and preserves on-time success", async () => {
  const h = harness({}, undefined, { spawn: 6000 });
  assert.equal(h.timerDelays[0], 2000); h.elapsed(7999); h.succeed();
  assert.equal(JSON.stringify(await h.pending), JSON.stringify([{ id: "fixture" }])); h.close();
});
test("CLI query refuses a send that expires during JSON encoding", async () => {
  const h = harness({}, undefined, { stringify: 8000 }); h.succeed();
  assert.equal(await h.pending, null); assert.equal(h.writes.length, 0); h.close();
});
test("CLI query refuses normalization after its active deadline", async () => {
  const h = harness({}, undefined, { normalize: 8000 }); h.succeed();
  assert.equal(await h.pending, null); h.close();
});
test("CLI query clamps remaining timers after long uptime", async () => {
  const h = harness({ timeoutMs: 2_147_483_647 }, undefined, { start: 3_000_000_000.1 });
  assert.equal(h.timerDelays[0], 2_147_483_647); h.succeed();
  assert.equal(JSON.stringify(await h.pending), JSON.stringify([{ id: "fixture" }])); h.close();
});

test("CLI query refuses an expired owner deadline before spawning", async () => {
  const h = harness({}, undefined, { remaining: () => 0 }); h.succeed();
  assert.equal(await h.pending, null); assert.equal(h.spawns(), 0); h.close();
});
test("CLI query uses its owner's remaining budget instead of renewing it", async () => {
  let left = 5000; const h = harness({}, undefined, { remaining: () => left });
  assert.equal(h.timerDelays[0], 5000); left = 0; h.succeed(); assert.equal(await h.pending, null); h.close();
});
