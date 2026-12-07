import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { Writable } from "node:stream";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// Evaluate only the existing owner-input helper, with no application imports,
// user-state initialization, native provider launch or host process signals.
const source = readFileSync(new URL("./flow-copilot-session.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("flow-copilot-session.ts", source, ts.ScriptTarget.Latest, true);
const functions = ast.statements.filter((statement) => ts.isFunctionDeclaration(statement)
  && ["processIsGone", "closeSupervisorOwnerInput"].includes(statement.name?.text ?? ""));
assert.equal(functions.length, 2);
const code = ts.transpileModule(functions.map((node) => node.getText(ast)).join("\n")
  + "\nmodule.exports = closeSupervisorOwnerInput;", { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;

test("owner EOF refuses and destroys its own blocked input within the budget", async () => {
  const input = new Writable({ write(_chunk, _encoding, _callback) { /* owned blocked sink */ } });
  input.write("pending owned fixture bytes");
  const module = { exports: undefined as unknown };
  runInNewContext(code, { module, performance, setTimeout, clearTimeout, COPILOT_PROCESS_TERMINATION_GRACE_MS: 400 });
  const close = module.exports as (child: { stdin: Writable }, timeoutMs: number) => Promise<void>;
  const fallback = setTimeout(() => input.emit("error", new Error("Fixture fallback fired")), 1000);
  try {
    await assert.rejects(close({ stdin: input }, 10), /owner input.*deadline/i);
    assert.equal(input.destroyed, true);
  } finally { clearTimeout(fallback); input.destroy(); }
});

test("owner EOF settles promptly when its own input drains", async () => {
  const input = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  input.write("owned fixture");
  const module = { exports: undefined as unknown };
  runInNewContext(code, { module, performance, setTimeout, clearTimeout, COPILOT_PROCESS_TERMINATION_GRACE_MS: 400 });
  await (module.exports as (child: { stdin: Writable }, timeoutMs: number) => Promise<void>)({ stdin: input }, 100);
  assert.equal(input.writableFinished, true);
});

test("late owner-input drain cannot beat an expired deadline timer", async () => {
  let now = 100;
  let completeWrite: (() => void) | undefined;
  const input = new Writable({ write(_chunk, _encoding, callback) { completeWrite = callback; } });
  input.write("owned fixture");
  const module = { exports: undefined as unknown };
  runInNewContext(code, { module, performance: { now: () => now }, setTimeout, clearTimeout, COPILOT_PROCESS_TERMINATION_GRACE_MS: 400 });
  const pending = (module.exports as (child: { stdin: Writable }, timeoutMs: number) => Promise<void>)({ stdin: input }, 10);
  now = 111;
  completeWrite!();
  try { await assert.rejects(pending, /owner input.*deadline/i); }
  finally { input.destroy(); }
});

test("an already-ending blocked input still receives a bounded drain attempt", async () => {
  const input = new Writable({ write(_chunk, _encoding, _callback) { /* owned blocked sink */ } });
  input.write("owned fixture");
  input.end();
  assert.equal(input.writableEnded, true);
  assert.equal(input.writableFinished, false);
  const module = { exports: undefined as unknown };
  runInNewContext(code, { module, performance, setTimeout, clearTimeout, COPILOT_PROCESS_TERMINATION_GRACE_MS: 400 });
  const fallback = setTimeout(() => input.emit("error", new Error("Fixture fallback fired")), 1000);
  try {
    await assert.rejects((module.exports as (child: { stdin: Writable }, timeoutMs: number) => Promise<void>)({ stdin: input }, 10), /owner input.*deadline/i);
    assert.equal(input.destroyed, true);
  } finally { clearTimeout(fallback); input.destroy(); }
});

const closeWaitFunction = ast.statements.find((statement) => ts.isFunctionDeclaration(statement)
  && statement.name?.text === "waitForChildClose");
assert.ok(closeWaitFunction);
const closeWaitCode = ts.transpileModule(closeWaitFunction.getText(ast)
  + "\nmodule.exports = waitForChildClose;", { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;

for (const elapsed of [9, 10, 11]) {
  test(`supervisor close at elapsed ${elapsed} respects its phase deadline`, async () => {
    let now = 100;
    const child = new EventEmitter();
    const closed = new WeakSet();
    const module = { exports: undefined as unknown };
    runInNewContext(closeWaitCode, { module, CLOSED_SUPERVISORS: closed, performance: { now: () => now }, setTimeout, clearTimeout });
    const wait = module.exports as (child: EventEmitter, timeoutMs: number) => Promise<boolean>;
    const pending = wait(child, 10);
    now += elapsed;
    child.emit("close");
    assert.equal(await pending, elapsed < 10);
    assert.equal(child.listenerCount("close"), 0);
    assert.equal(closed.has(child), true, "late close still records identity retirement and prevents later signals");
    assert.equal(await wait(child, 10), true, "an already observed close needs no new wait");
  });
}
