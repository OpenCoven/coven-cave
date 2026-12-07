import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import ts from "typescript";
import childProcess, { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, chmodSync, linkSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { discoverBoundaries, compareInventory, auditContracts, packInventory, unpackInventory, validateRustParserReply } from "./process-boundary-inventory.mjs";
import { connectJavascriptModules, javascriptModuleFacts } from "./process-boundary-javascript-graph.mjs";

function fixture(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), "cave-boundary-inventory-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, source] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), source);
  }
  return root;
}

test("renamed process imports and multi-hop wrappers retain the primitive call", (t) => {
  const root = fixture(t, {
    "src/wrapper.ts": 'import { spawn as launch } from "node:child_process"; const first = launch; const second = first; export const wrapper = () => second("node", []);',
    "src/client.ts": 'import { wrapper as run } from "./wrapper"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((r) => r.file === "src/wrapper.ts" && r.kind === "call" && r.capability.includes("child_process.spawn")));
  assert.equal(compareInventory(rows, []).missing.length, rows.length);
});

test("relative wrapper consumers are source-bound unresolved obligations", (t) => {
  const root = fixture(t, {
    "src/wrapper.ts": 'import {spawn} from "node:child_process"; export const run = (args) => spawn("node", args);',
    "src/client.ts": 'import {run} from "./wrapper"; run(["first"]);',
  });
  const before = discoverBoundaries(root);
  assert.ok(before.some((r) => r.file === "src/client.ts" && r.kind === "source-review"));
  writeFileSync(path.join(root, "src/client.ts"), 'import {run} from "./wrapper"; run(["changed"]); run(["second"]);');
  assert.ok(compareInventory(discoverBoundaries(root), before).changed.length > 0);
});

test("cross-file wrapper calls are individually discovered through local aliases", (t) => {
  const root = fixture(t, {
    "src/wrapper.ts": 'import {spawn} from "node:child_process"; export function run(args) { return spawn("node", args); }',
    "src/client.ts": 'import {run as launch} from "./wrapper"; const again = launch; again(["first"]); again(["second"]);',
  });
  const rows = discoverBoundaries(root);
  const calls = rows.filter((r) => r.file === "src/client.ts" && r.kind === "call" && r.capability.startsWith("local-wrapper:") && r.capability.includes("child_process.spawn"));
  assert.equal(calls.length, 2);
  assert.ok(calls.every((r) => /^[a-f0-9]{64}$/.test(r.dependencyHash ?? "")));
  assert.ok(rows.some((r) => r.file === "src/client.ts" && r.kind === "source-review"));
});

test("barrels, default wrappers and namespaces preserve a multi-file call chain", (t) => {
  const root = fixture(t, {
    "src/wrapper.ts": 'import {execFile} from "child_process"; export default function run() { execFile("tool", []); }',
    "src/bridge.ts": 'export {default as invoke} from "./wrapper.js";',
    "src/index.ts": 'export * from "./bridge";',
    "src/client.ts": 'import * as api from "./index"; const {invoke: launch} = api; function middle() { launch(); } export const run = () => middle(); run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.filter((r) => r.file === "src/client.ts" && r.kind === "call" && r.capability.includes("local-wrapper:") && r.capability.includes("child_process.execFile")).length >= 3);
});

test("static CommonJS and await-import consumers retain wrapper calls", (t) => {
  const root = fixture(t, {
    "src/wrapper.cjs": 'const cp = require("node:child_process"); function run() { cp.spawn("node", []); } module.exports = {run};',
    "src/cjs.cjs": 'const {run: launch} = require("./wrapper.cjs"); launch();',
    "src/dynamic.mjs": 'const api = await import("./wrapper.cjs"); api.run();',
  });
  const rows = discoverBoundaries(root);
  for (const file of ["src/cjs.cjs", "src/dynamic.mjs"]) assert.ok(rows.some((r) => r.file === file && r.kind === "call" && r.capability.includes("local-wrapper:") && r.capability.includes("child_process.spawn")), file);
});

test("cycles terminate and callee edits invalidate unchanged wrapper consumers", (t) => {
  const root = fixture(t, {
    "src/a.ts": 'import {b} from "./b"; export function a() { b(); }',
    "src/b.ts": 'import {spawn} from "child_process"; import {a} from "./a"; export function b() { if (false) a(); spawn("node", []); }',
    "src/client.ts": 'import {a} from "./a"; a();',
  });
  const before = discoverBoundaries(root);
  const caller = before.find((r) => r.file === "src/client.ts" && r.kind === "call" && r.capability.includes("local-wrapper:"));
  assert.ok(caller?.dependencyHash);
  writeFileSync(path.join(root, "src/b.ts"), 'import {spawn} from "child_process"; import {a} from "./a"; export function b() { if (false) a(); spawn("node", ["changed"]); }');
  const after = discoverBoundaries(root);
  const next = after.find((r) => r.id === caller.id);
  assert.equal(next.sourceHash, caller.sourceHash);
  assert.notEqual(next.dependencyHash, caller.dependencyHash);
  assert.ok(compareInventory(after, before).changed.some((r) => r.id === caller.id));
  assert.deepEqual(unpackInventory(packInventory(after)).find((r) => r.id === caller.id).dependencyHash, next.dependencyHash);
});

test("wrapper review records bind the dependency closure separately from the caller source", (t) => {
  const root = fixture(t, {
    "src/wrapper.ts": 'import {spawn} from "child_process"; export const run = () => spawn("tool");',
    "src/client.ts": 'import {run} from "./wrapper"; run();',
  });
  const rows = discoverBoundaries(root);
  const pending = rows.map((r) => ({ ...r, contract: { status: "unverified", reason: "Synthetic audit fixture" } }));
  const call = pending.find((r) => r.file === "src/client.ts" && r.kind === "call" && r.capability.startsWith("local-wrapper:"));
  assert.ok(call);
  call.contract = { status: "verified", classification: "boundary", owner: "synthetic-record-validator-fixture", reviewedSourceHash: call.sourceHash,
    dimensions: Object.fromEntries(["environment", "arguments", "deadline", "output", "cancellation", "descendants", "permissions", "paths"].map((name) => [name, { status: "not-applicable", reason: "Synthetic schema test only, not a production proof" }])),
  };
  call.contract.dimensions.arguments = { status: "verified", reason: "Synthetic schema fixture only, not a production argument proof", test: "validator fixture", command: "node --test scripts/process-boundary-inventory.test.mjs", platform: "synthetic", receiptSha256: "f".repeat(64) };
  assert.ok(auditContracts(rows, pending).invalid.some((reason) => reason.includes("reviewed dependency hash")));
  call.contract.reviewedDependencyHash = call.dependencyHash;
  assert.equal(auditContracts(rows, pending).invalid.length, 0);
  call.contract.reviewedDependencyHash = "0".repeat(64);
  assert.ok(auditContracts(rows, pending).invalid.some((reason) => reason.includes("reviewed dependency hash")));
  const packed = packInventory(rows);
  packed.files["src/client.ts"].dependencyHash = "malformed";
  assert.throws(() => unpackInventory(packed), /Invalid inventory file/);
});

test("side-effect imports, namespace exports and bare loads seal their runtime dependencies", (t) => {
  for (const setup of ['import "./setup";', 'export * as settings from "./setup";', 'require("./setup");']) {
    const root = fixture(t, {
      "src/wrapper.ts": `${setup} import {spawn} from "child_process"; export const run = () => spawn("tool");`,
      "src/setup.ts": 'export const flag = "before";',
      "src/client.ts": 'import {run} from "./wrapper"; run();',
    });
    const rows = discoverBoundaries(root);
    const caller = rows.find((r) => r.file === "src/client.ts" && r.kind === "call" && r.capability.startsWith("local-wrapper:"));
    assert.ok(caller);
    writeFileSync(path.join(root, "src/setup.ts"), 'export const flag = "after";');
    const next = discoverBoundaries(root).find((r) => r.id === caller.id);
    assert.notEqual(next.dependencyHash, caller.dependencyHash, setup);
  }
});

test("namespace aliases and destructuring retain indirect member calls", (t) => {
  const root = fixture(t, {
    "src/wrapper.ts": 'import {spawn} from "child_process"; export function run() { spawn("tool"); }',
    "src/client.ts": 'import * as original from "./wrapper"; const first = original; const second = first; second.run(); const {run: launch} = second; launch();',
  });
  const calls = discoverBoundaries(root).filter((r) => r.file === "src/client.ts" && r.kind === "call" && r.capability.startsWith("local-wrapper:") && r.capability.includes("child_process.spawn"));
  assert.equal(calls.length, 2);
});

test("inline wrapper inventory never copies command or credential literals from its expression", (t) => {
  const root = fixture(t, { "src/inline.ts": 'import {spawn} from "child_process"; (() => spawn("private-command", ["fixture-secret-value"]))();' });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((r) => r.kind === "call" && r.capability.startsWith("local-wrapper:") && r.capability.includes("child_process.spawn")));
  assert.doesNotMatch(JSON.stringify(rows), /private-command|fixture-secret-value/);
});

test("exhausted graph propagation retains an unresolved obligation for every source unit", () => {
  const model = (file) => ({ file, sourceHash: "a".repeat(64), seeds: new Map([["source", new Set(["child_process.spawn"])]]),
    edges: [["consumer", "source"]], links: [], namespaces: [], stars: [], exports: new Set(), specifiers: new Set(), calls: [], captures: [] });
  const models = new Map(["src/a.ts", "src/b.ts"].map((file) => [file, model(file)]));
  const { rows } = connectJavascriptModules(models, { maxInsertions: 0 });
  assert.deepEqual(rows.filter((r) => r.kind === "source-review" && r.capability === "javascript-wrapper-analysis-limit").map((r) => r.file).sort(), [...models.keys()].sort());
  assert.throws(() => connectJavascriptModules(models, { maxInsertions: Infinity }), /budget/);
});

test("one fanout cannot overshoot the capability propagation budget", () => {
  const file = "src/budget.ts";
  const model = { file, sourceHash: "a".repeat(64), seeds: new Map([["source", new Set(["child_process.spawn", "child_process.execFile"])]]),
    edges: [["consumer", "source"]], links: [], namespaces: [], stars: [], exports: new Set(), specifiers: new Set(), captures: [],
    calls: [{ line: 1, column: 1, refs: ["consumer"], direct: new Set(), label: "Identifier" }] };
  const { rows } = connectJavascriptModules(new Map([[file, model]]), { maxInsertions: 1 });
  assert.ok(rows.some((r) => r.capability === "javascript-wrapper-analysis-limit"));
  const call = rows.find((r) => r.kind === "call");
  assert.ok(call.capability.split(" => ")[1].split(" | ").length <= 1);
});

test("the Cave alias configuration is source-bound and sealed into wrapper reviews", (t) => {
  const root = fixture(t, {
    "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}',
    "src/wrapper.ts": 'import {spawn} from "child_process"; export const run = () => spawn("tool");',
    "src/client.ts": 'import {run} from "@/wrapper"; run();',
  });
  const before = discoverBoundaries(root);
  const caller = before.find((r) => r.file === "src/client.ts" && r.kind === "call" && r.capability.startsWith("local-wrapper:"));
  assert.ok(caller);
  assert.ok(before.some((r) => r.file === "tsconfig.json" && r.kind === "source-review"));
  writeFileSync(path.join(root, "tsconfig.json"), '{"compilerOptions":{"strict":false,"paths":{"@/*":["./src/*"]}}}');
  const next = discoverBoundaries(root).find((r) => r.id === caller.id);
  assert.notEqual(caller.dependencyHash, next.dependencyHash);
});

test("declared exact and wildcard compiler aliases resolve only to scanned source", (t) => {
  const root = fixture(t, {
    "tsconfig.json": '{"compilerOptions":{"paths":{"@named/*":["./src/*"],"@direct":["./src/wrapper"],"@outside":["../../outside"]}}}',
    "src/wrapper.ts": 'import {spawn} from "child_process"; export const run = () => spawn("tool");',
    "src/client.ts": 'import {run} from "@named/wrapper"; import {run as second} from "@direct"; import {run as unknown} from "@outside"; run(); second(); unknown();',
  });
  const rows = discoverBoundaries(root);
  assert.equal(rows.filter((r) => r.file === "src/client.ts" && r.kind === "call" && r.capability.startsWith("local-wrapper:") && r.capability.includes("child_process.spawn")).length, 2);
  assert.ok(rows.some((r) => r.file === "src/client.ts" && r.kind === "module-review" && r.capability === "@outside"));
});

test("local dynamic imports, require and import-equals retain unresolved delegation", (t) => {
  for (const [name, initial] of Object.entries({
    "dynamic.ts": 'const {run} = await import("./wrapper");',
    "common.cjs": 'const {run} = require("./wrapper");',
    "equals.cts": 'import wrapper = require("./wrapper"); const run = wrapper.run;',
  })) {
    const file = `src/${name}`;
    const root = fixture(t, { [file]: `${initial} run(["first"]);` });
    const before = discoverBoundaries(root);
    assert.ok(before.some((r) => r.file === file && r.kind === "source-review"), name);
    writeFileSync(path.join(root, file), `${initial} run(["changed"]); run(["second"]);`);
    assert.ok(compareInventory(discoverBoundaries(root), before).changed.length > 0, name);
  }
});

test("capabilities in JS containers cannot silently lose their obligations", (t) => {
  const root = fixture(t, {
    "src/object.ts": 'import {spawn} from "child_process"; const ops = {run: spawn}; ops.run("node");',
    "src/array.ts": 'import {spawn} from "child_process"; const [run] = [spawn]; run("node");',
  });
  const rows = discoverBoundaries(root);
  for (const file of ["src/object.ts", "src/array.ts"]) assert.ok(rows.some((r) => r.file === file && r.kind === "source-review" && r.capability.includes("storage")), file);
});

test("executable HTML and native launch configuration require review", (t) => {
  const root = fixture(t, {
    "src-tauri/startup.html": '<script>new WebSocket("ws://localhost:3333")</script>',
    "src-tauri/action.wxs": '<CustomAction ExeCommand="tool"/>',
    "scripts/job.plist": '<key>ProgramArguments</key><array><string>tool</string></array>',
  });
  const rows = discoverBoundaries(root);
  assert.equal(rows.filter((r) => r.kind === "source-review").length, 3);
});

test("package scripts, native configuration and dependency manifests cannot disappear as inert data", (t) => {
  const files = {
    "package.json": '{"scripts":{"start":"node scripts/launch.mjs"}}',
    "pnpm-lock.yaml": 'lockfileVersion: 9\nimporters: {}\n',
    "src-tauri/tauri.conf.json": '{"build":{"beforeBuildCommand":"pnpm build"}}',
    "scripts/native/Cargo.toml": '[package]\nbuild="launch.rs"\n',
    "src-tauri/Cargo.lock": 'version = 4\n',
  };
  const root = fixture(t, files);
  const before = discoverBoundaries(root);
  for (const file of Object.keys(files)) {
    assert.ok(before.some((r) => r.file === file && r.kind === "source-review"), file);
    writeFileSync(path.join(root, file), `${files[file]}\n `);
  }
  const drift = compareInventory(discoverBoundaries(root), before);
  for (const file of Object.keys(files)) assert.ok(drift.changed.some((r) => r.file === file), file);
  assert.equal(auditContracts(before, unpackInventory(packInventory(before))).unverified.length, before.length);
});

test("the generated catalogue is excluded from its own source hash denominator", (t) => {
  const root = fixture(t, {
    "scripts/process-boundary-inventory.json": '{}',
    "src-tauri/tauri.conf.json": '{"build":{"beforeDevCommand":"tool"}}',
  });
  const rows = discoverBoundaries(root);
  assert.ok(!rows.some((r) => r.file === "scripts/process-boundary-inventory.json"));
  assert.ok(rows.some((r) => r.file === "src-tauri/tauri.conf.json"));
  writeFileSync(path.join(root, "scripts/process-boundary-inventory.json"), JSON.stringify(packInventory(rows)));
  assert.deepEqual(compareInventory(discoverBoundaries(root), rows), { missing: [], changed: [], removed: [] });
});

test("JSON package lifecycle and platform Tauri hooks have individual source positions without executing them", (t) => {
  const root = fixture(t, {
    "package.json": '{\n "scripts": {\n "preinstall": "exit 91",\n "test": "node script.js && tool"\n }}',
    "src-tauri/tauri.conf.json": '{"build":{"beforeDevCommand":"tool", "beforeBuildCommand":{"script":"build","cwd":"工具 path"}}}',
    "src-tauri/tauri.windows.conf.json": '{"build":{"beforeBundleCommand":"windows tool"}}',
  });
  const rows = discoverBoundaries(root);
  for (const capability of ["configuration:package-script:preinstall", "configuration:package-script:test", "configuration:tauri-hook:beforeDevCommand", "configuration:tauri-hook:beforeBuildCommand", "configuration:tauri-hook:beforeBundleCommand"]) {
    assert.ok(rows.some((r) => r.kind === "call" && r.capability === capability), capability);
  }
  assert.equal(rows.find((r) => r.capability === "configuration:package-script:preinstall").line, 3);
  assert.ok(rows.some((r) => r.file === "src-tauri/tauri.windows.conf.json" && r.kind === "source-review"), "individual hooks do not close whole-file/delegate obligations");
});

test("malformed JSON and non-string command shapes remain explicit unresolved obligations", (t) => {
  const root = fixture(t, {
    "package.json": '{"scripts":{"install":{"unknown":"tool"}}}',
    "src-tauri/tauri.conf.json": '{"build":{"beforeDevCommand":{"script":false}}}',
    "scripts/nested/package.json": '{broken json',
  });
  const rows = discoverBoundaries(root);
  for (const file of ["package.json", "src-tauri/tauri.conf.json", "scripts/nested/package.json"]) {
    assert.ok(rows.some((r) => r.file === file && r.kind === "source-review" && /json-(?:command-shape|parse-failed)/.test(r.capability)), file);
  }
});

test("the standalone server source entrypoint stays in the denominator", (t) => {
  const root = fixture(t, { "server.ts": 'import {createServer} from "node:http"; createServer().listen(3000);' });
  assert.ok(discoverBoundaries(root).some((r) => r.file === "server.ts" && r.kind === "call"));
});

test("namespace, require, destructuring and computed access cannot disappear", (t) => {
  const root = fixture(t, {
    "scripts/launch.cjs": 'const cp = require("child_process"); const { execFile: run } = cp; run("node", []); cp[method]("node", []);',
    "src/socket.ts": 'import * as net from "node:net"; net["createServer"](); const connect = net.connect.bind(net); connect("socket");',
  });
  const rows = discoverBoundaries(root);
  for (const capability of ["child_process.execFile", "net.createServer", "net.connect"]) {
    assert.ok(rows.some((r) => r.kind === "call" && r.capability.includes(capability)), capability);
  }
  assert.ok(rows.some((r) => r.capability.includes("child_process.*")), "computed unknown method requires review");
});

test("dynamic imports, capability escapes and reassignment require review", (t) => {
  const root = fixture(t, {
    "src/dynamic.ts": 'const cp = await import("node:child_process"); let execute; execute = cp.spawn; register(execute); execute("node", []); const other = require(moduleName);',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((r) => r.kind === "call" && r.capability.includes("child_process.spawn")));
  assert.ok(rows.some((r) => r.kind === "escape"), "passing a capability needs an explicit wrapper/escape review");
  assert.ok(rows.some((r) => r.kind === "dynamic-load"));
});

test("import-equals and aliased require/createRequire retain load and spawn", (t) => {
  const root = fixture(t, {
    "src/equals.cts": 'import cp = require("node:child_process"); cp.spawn("node", []);',
    "scripts/alias.cjs": 'const load = require; const cp = load("child_process"); cp.spawn("node", []);',
    "scripts/esm.mjs": 'import { createRequire as makeLoader } from "node:module"; const load = makeLoader(import.meta.url); const cp = load("child_process"); cp.spawn("node", []);',
  });
  const rows = discoverBoundaries(root);
  for (const file of ["src/equals.cts", "scripts/alias.cjs", "scripts/esm.mjs"]) {
    assert.ok(rows.some((r) => r.file === file && r.kind === "call" && r.capability.includes("child_process.spawn")), file);
  }
});

test("destructuring assignment and exported capability references are obligations", (t) => {
  const root = fixture(t, {
    "src/exports.ts": 'import cp from "child_process"; let run; ({ spawn: run } = cp); export { run }; run("node", []);',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((r) => r.kind === "call" && r.capability.includes("child_process.spawn")));
  assert.ok(rows.some((r) => r.kind === "escape"));
});

test("promisified launchers, aliased eval and listener handles remain visible", (t) => {
  const root = fixture(t, {
    "src/wrapped.ts": 'import { execFile } from "node:child_process"; import { promisify as wrap } from "node:util"; const run = wrap(execFile); run("node", []); const evaluate = eval; evaluate(code);',
    "src/listen.ts": 'import { createServer } from "node:net"; const server = createServer(); const start = server.listen.bind(server); start("/tmp/fixture.sock");',
  });
  const rows = discoverBoundaries(root);
  for (const capability of ["child_process.execFile", "ambient.eval", "net.createServer().listen"]) {
    assert.ok(rows.some((r) => r.kind === "call" && r.capability.includes(capability)), capability);
  }
});

test("aliased builtin loaders and destructured socket constructors are visible", (t) => {
  const root = fixture(t, {
    "src/builtin.ts": 'const load = process.getBuiltinModule; const cp = load("child_process"); cp.spawn("node", []);',
    "src/construct.ts": 'import { Socket as Channel } from "node:net"; const channel = new Channel(); channel.connect("fixture.sock");',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((r) => r.kind === "call" && r.capability.includes("child_process.spawn")));
  assert.ok(rows.some((r) => r.kind === "call" && r.capability.includes("net.Socket().connect")));
});

test("generated-directory names cannot hide source under a different location", (t) => {
  const root = fixture(t, {
    "src/target/escape.ts": 'import { spawn } from "child_process"; spawn("node");',
    "scripts/target/run.sh": 'exec node\n',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((r) => r.file === "src/target/escape.ts" && r.kind === "call"));
  assert.ok(rows.some((r) => r.file === "scripts/target/run.sh"));
});

test("foreign, extensionless and unknown executable sources stay in denominator", (t) => {
  const root = fixture(t, {
    "src-tauri/src/main.rs": 'use std::process::Command as Launch; fn run() { Launch::new("node").spawn(); }',
    "scripts/run.py": 'import subprocess as child\nchild.run(["node"])\n',
    "scripts/run.sh": 'exec "$tool" "$@"\n',
    "scripts/custom": '#!/bin/sh\nexec "$tool"\n',
    "scripts/custom.zig": 'extern fn spawn() void;\n',
  });
  const rows = discoverBoundaries(root);
  for (const file of ["src-tauri/src/main.rs", "scripts/run.sh", "scripts/custom", "scripts/custom.zig"]) {
    assert.ok(rows.some((r) => r.file === file && r.kind === "source-review"), file);
  }
});

test("Python AST discovery follows aliases and records indirect/dynamic operations", (t) => {
  const root = fixture(t, {
    "scripts/python.py": 'import subprocess as child\nfrom socket import socket as Channel\nrun = child.run\nrun(["node"])\ns = Channel()\ns.bind("fixture.sock")\ngetattr(child, operation)(args)\nraise RuntimeError("source must never execute")\n',
    "scripts/broken.py": 'def broken(:\n',
  });
  const rows = discoverBoundaries(root);
  for (const capability of ["subprocess.run", "socket.socket", "socket.socket().bind"]) {
    assert.ok(rows.some((r) => r.kind === "call" && r.capability.includes(capability)), capability);
  }
  assert.ok(rows.some((r) => r.kind === "source-review" && r.file === "scripts/broken.py"));
  assert.ok(rows.some((r) => r.kind === "dynamic-load" && r.file === "scripts/python.py"));
});

test("Python container storage and returned capabilities remain obligations", (t) => {
  const root = fixture(t, {
    "scripts/storage.py": 'import subprocess as child\nops = {"run": child.run}\nrun, = (child.run,)\ndef expose():\n return child.run\n',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((r) => r.kind === "source-review" && r.capability.includes("storage")));
  assert.ok(rows.some((r) => r.kind === "escape" && r.capability.includes("subprocess.run")));
});

test("Rust bridge retains cfg paths or a missing-helper obligation; native lane requires the helper", (t) => {
  const root = fixture(t, {
    "src-tauri/native.rs": 'use std::process::Command as Launch; fn run() { Launch::new("tool").spawn(); } #[cfg(windows)] fn win() { CreateNamedPipeW(name, flags); }',
  });
  const rows = discoverBoundaries(root);
  const executable = new URL(`./process-boundary-rust/target/debug/cave-process-boundary-rust${process.platform === "win32" ? ".exe" : ""}`, import.meta.url);
  if (!existsSync(executable) && process.env.COVEN_BOUNDARY_REQUIRE_RUST !== "1") {
    assert.ok(rows.some((r) => r.kind === "source-review" && r.capability === "rust-parser-unavailable-or-stale"));
    assert.equal(auditContracts(rows, unpackInventory(packInventory(rows))).unverified.length, rows.length);
    return;
  }
  for (const target of ["std::process::Command::new", "rust-method:spawn", "CreateNamedPipeW"]) {
    assert.ok(rows.some((r) => r.kind === "call" && r.capability.includes(target)), target);
  }
  assert.ok(rows.some((r) => r.kind === "source-review"), "imports and platform attributes still need proof");
});

test("Rust parser replies bind current helper inputs and reject unknown source units", () => {
  const identity = { parserSource: "current-source", parserManifest: "current-manifest", parserLock: "current-lock" };
  const inputs = [{ file: "src-tauri/a.rs", sourceHash: "source-hash" }];
  const row = { file: inputs[0].file, line: 1, column: 1, kind: "call", capability: "rust:Command::new" };
  const reply = { schemaVersion: 1, ...identity, rows: [row] };
  assert.equal(validateRustParserReply(reply, inputs, identity)[0].sourceHash, "source-hash");
  assert.throws(() => validateRustParserReply({ ...reply, parserSource: "stale" }, inputs, identity), /stale/);
  assert.throws(() => validateRustParserReply({ ...reply, rows: [{ ...row, file: "outside.rs" }] }, inputs, identity), /unknown/);
  assert.throws(() => validateRustParserReply({ ...reply, rows: [] }, inputs, identity), /missing/);
});

test("source and removed rows invalidate recorded inventory; output deterministic", (t) => {
  const root = fixture(t, { "src/a.ts": 'import { spawn } from "node:child_process"; spawn("node", []);' });
  const rows = discoverBoundaries(root);
  assert.deepEqual(discoverBoundaries(root), rows);
  assert.deepEqual(compareInventory(rows, rows), { missing: [], changed: [], removed: [] });
  writeFileSync(path.join(root, "src/a.ts"), 'import { spawn } from "node:child_process"; spawn("other", []);');
  const comparison = compareInventory(discoverBoundaries(root), rows);
  assert.ok(comparison.changed.length + comparison.missing.length > 0);
  assert.equal(compareInventory([], rows).removed.length, rows.length);
});

test("comments and inert strings are not calls; no repository source is executed", (t) => {
  const root = fixture(t, { "src/inert.ts": '// spawn("node");\nconst example = `require("child_process").spawn()`; throw new Error("must not run");' });
  assert.ok(discoverBoundaries(root).every((row) => row.kind !== "call"));
});

test("unclassified JS source cannot disappear from the source drift catalogue", (t) => {
  const root = fixture(t, { "src/unknown.js": 'const run = opaque[name]; run(input);' });
  const before = discoverBoundaries(root);
  assert.ok(before.some((r) => r.file === "src/unknown.js" && r.kind === "source-review"));
  writeFileSync(path.join(root, "src/unknown.js"), 'module.require("child_process").spawn("node");');
  const drift = compareInventory(discoverBoundaries(root), before);
  assert.ok(drift.changed.length + drift.missing.length + drift.removed.length > 0);
});

test("unclassified Python source also retains a review obligation", (t) => {
  const root = fixture(t, { "scripts/unknown.py": 'callback = globals()[name]\ncallback(value)\n' });
  assert.ok(discoverBoundaries(root).some((r) => r.file === "scripts/unknown.py" && r.kind === "source-review"));
});

test("symlinked files and directories are obligations without following targets", (t) => {
  const root = fixture(t, { "src/a.ts": "export {};" });
  symlinkSync(tmpdir(), path.join(root, "src/outside"));
  symlinkSync(path.join(root, "src/a.ts"), path.join(root, "src/link.ts"));
  const rows = discoverBoundaries(root);
  assert.equal(rows.filter((r) => r.kind === "symlink-review").length, 2);
  assert.ok(rows.every((r) => ["src/a.ts", "src/outside", "src/link.ts"].includes(r.file)));
});

test("registered discovery cannot count as a proven contract", (t) => {
  const root = fixture(t, { "src/run.ts": 'import { spawn } from "child_process"; spawn("node");' });
  const rows = discoverBoundaries(root);
  const audit = auditContracts(rows, rows);
  assert.ok(audit.invalid.length > 0, "every row needs an explicit contract record");
  const pending = rows.map((r) => ({ ...r, contract: { status: "unverified", reason: "Awaiting per-boundary review" } }));
  assert.equal(auditContracts(rows, pending).invalid.length, 0);
  assert.equal(auditContracts(rows, pending).unverified.length, rows.length);
  const forged = rows.map((r) => ({ ...r, contract: { status: "verified" } }));
  assert.equal(auditContracts(rows, forged).invalid.length, rows.length);
});

test("duplicate IDs and mismatched source cannot pass a contract audit", (t) => {
  const root = fixture(t, { "src/run.ts": 'import { spawn } from "child_process"; spawn("node");' });
  const rows = discoverBoundaries(root);
  const pending = rows.map((r) => ({ ...r, contract: { status: "unverified", reason: "Awaiting review" } }));
  assert.ok(auditContracts(rows, [...pending, pending[0]]).invalid.length > 0);
  pending[0].sourceHash = "old-source";
  assert.ok(auditContracts(rows, pending).drift.changed.length > 0);
});

test("compact file catalogue retains every source/position and pending contract", (t) => {
  const root = fixture(t, { "src/a.ts": 'import cp from "child_process"; cp.spawn("node"); cp.execFile("node");' });
  const rows = discoverBoundaries(root);
  const packed = packInventory(rows);
  const unpacked = unpackInventory(JSON.parse(JSON.stringify(packed)));
  assert.deepEqual(unpacked.map(({ contract, ...row }) => row), rows);
  assert.equal(auditContracts(rows, unpacked).unverified.length, rows.length);
  assert.throws(() => unpackInventory({ schemaVersion: 10, files: {} }), /schema/);
});

test("Shell bridge enumerates sh/bash and extensionless shell entrypoints or retains missing-parser obligations", (t) => {
  const sources = {
    "scripts/tool.sh": 'wrap() { node "$@"; }\nwrap x | ssh fixture -- true\n',
    "scripts/worker.bash": 'value=$(python3 -c "fixture")\n"$RUNNER" < <(printf fixture) > /dev/tcp/fixture/9\n',
    "scripts/entrypoint": '#!/usr/bin/env -S bash -e\nnode fixture\n',
    "scripts/probe.ps1": 'Start-Process fixture',
  };
  const root = fixture(t, sources); const rows = discoverBoundaries(root);
  const executable = new URL(`./process-boundary-rust/target/debug/cave-process-boundary-rust${process.platform === "win32" ? ".exe" : ""}`, import.meta.url);
  const shells = Object.keys(sources).filter((file) => !file.endsWith(".ps1"));
  if (!existsSync(executable) && process.env.COVEN_BOUNDARY_REQUIRE_RUST !== "1") {
    for (const file of shells) assert.ok(rows.some(r => r.file === file && r.capability === "shell-parser-unavailable-or-stale"));
  } else {
    for (const file of shells) assert.ok(rows.some(r => r.file === file && r.kind === "call" && r.capability.startsWith("shell:command:")), file);
    for (const capability of ["shell:pipeline", "shell:process-substitution", "shell:redirect"]) assert.ok(rows.some(r => r.kind === "call" && r.capability === capability), capability);
    assert.ok(rows.some(r => r.capability === "shell:dynamic-command-target"));
  }
  assert.ok(rows.some(r => r.file === "scripts/probe.ps1" && r.kind === "source-review" && ["powershell:whole-file-semantics", "powershell-parser-unavailable-or-stale"].includes(r.capability)));
  assert.equal(auditContracts(rows, unpackInventory(packInventory(rows))).unverified.length, rows.length);
});

test("Shell records remain source-bound across nested and malformed command changes", (t) => {
  const root = fixture(t, { "scripts/a.sh": '#!/bin/bash\nvalue=$(node fixture)\n' });
  const before = discoverBoundaries(root);
  writeFileSync(path.join(root, "scripts/a.sh"), '#!/bin/bash\nvalue=$(node changed)\nif broken; then\n');
  const after = discoverBoundaries(root);
  assert.ok(compareInventory(after, before).changed.length > 0);
  assert.ok(after.some(r => r.kind === "source-review"));
  assert.notEqual(after[0].sourceHash, before[0].sourceHash);
  const executable = new URL(`./process-boundary-rust/target/debug/cave-process-boundary-rust${process.platform === "win32" ? ".exe" : ""}`, import.meta.url);
  if (existsSync(executable) || process.env.COVEN_BOUNDARY_REQUIRE_RUST === "1") assert.ok(after.some(r => r.capability === "shell:parse-error"));
});


test("Executable bits and shebangs cannot hide source behind an inert extension", (t) => {
  const root = fixture(t, {
    "scripts/disguised.txt": "#!/bin/sh\nnode fixture\n",
    "scripts/executable.txt": "foreign executable source without a recognized interpreter\n",
    "scripts/other.md": "#!/usr/bin/env python3\nimport subprocess\nsubprocess.run(['fixture'])\n",
    "scripts/inert.txt": "ordinary fixture data\n",
  });
  chmodSync(path.join(root, "scripts/executable.txt"), 0o755);
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(r => r.file === "scripts/disguised.txt"), "shebang source must be retained even without an executable mode");
  assert.ok(rows.some(r => r.file === "scripts/other.md" && r.kind === "source-review"), "other interpreter shebang remains an explicit obligation");
  if (process.platform !== "win32") assert.ok(rows.some(r => r.file === "scripts/executable.txt" && r.kind === "source-review"), "POSIX executable metadata cannot be ignored");
  assert.ok(!rows.some(r => r.file === "scripts/inert.txt"));
  const executable = new URL(`./process-boundary-rust/target/debug/cave-process-boundary-rust${process.platform === "win32" ? ".exe" : ""}`, import.meta.url);
  if (existsSync(executable) || process.env.COVEN_BOUNDARY_REQUIRE_RUST === "1") assert.ok(rows.some(r => r.file === "scripts/disguised.txt" && r.capability === "shell:command:node"));
});


test("CLI rejects surplus proof flags instead of silently running registration only", () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("./process-boundary-inventory.mjs", import.meta.url)), "--check", "scripts/process-boundary-inventory.json", "--require-proof"], { encoding: "utf8", timeout: 60000 });
  assert.equal(result.status, 2, "ambiguous mode flags must be a usage error");
  assert.match(result.stderr, /Usage:/);
});

test("C native calls and platform branches need individual candidates or explicit parser absence", (t) => {
  const root = fixture(t, { "scripts/native.c": '#include <stdlib.h>\n#ifdef _WIN32\nvoid windows(void) { CreateNamedPipeW(0,0,0,0,0,0,0,0); }\n#else\nvoid unix_path(void) { socket(0,0,0); }\n#endif\n#define LAUNCH(value) system(value)\nvoid run(void) { system("fixture-only-not-executed"); int (*launch)(const char*) = system; (*launch)("fixture"); }\n' });
  const rows = discoverBoundaries(root);
  const executable = new URL(`./process-boundary-rust/target/debug/cave-process-boundary-rust${process.platform === "win32" ? ".exe" : ""}`, import.meta.url);
  if (!existsSync(executable) && process.env.COVEN_BOUNDARY_REQUIRE_RUST !== "1") {
    assert.ok(rows.some(r => r.capability === "c-parser-unavailable-or-stale"));
    return;
  }
  for (const capability of ["c:call:system", "c:call:socket", "c:call:CreateNamedPipeW", "c:call:indirect"]) assert.ok(rows.some(r => r.kind === "call" && r.capability === capability), capability);
  assert.ok(rows.some(r => r.kind === "source-review" && r.capability === "c:preprocessor"));
  assert.equal(auditContracts(rows, unpackInventory(packInventory(rows))).unverified.length, rows.length);
});

test("PowerShell commands, dynamic invocation and member calls need individual records", (t) => {
  const root = fixture(t, { "scripts/probe.ps1": 'if ($IsWindows) { Start-Process -FilePath "fixture-only" } else { & $launcher "fixture" }\n[System.Diagnostics.Process]::Start("fixture-only")\n$listener = [System.Net.Sockets.TcpListener]::new(0, 0)\nAdd-Type -TypeDefinition @\'\npublic class Fixture { public void Run() {} }\n\'@\n' });
  const rows = discoverBoundaries(root);
  const executable = new URL(`./process-boundary-rust/target/debug/cave-process-boundary-rust${process.platform === "win32" ? ".exe" : ""}`, import.meta.url);
  if (!existsSync(executable) && process.env.COVEN_BOUNDARY_REQUIRE_RUST !== "1") {
    assert.ok(rows.some(r => r.capability === "powershell-parser-unavailable-or-stale")); return;
  }
  for (const capability of ["powershell:command:start-process", "powershell:dynamic-invocation", "powershell:member-invocation"]) assert.ok(rows.some(r => r.kind === "call" && r.capability === capability), capability);
  assert.ok(rows.some(r => r.kind === "source-review" && r.capability === "powershell:embedded-program"));
  assert.equal(auditContracts(rows, unpackInventory(packInventory(rows))).unverified.length, rows.length);
});

test("BOM-marked UTF16 PowerShell source retains byte hashes and individual commands", (t) => {
  const text = 'Start-Process -FilePath "fixture 工具"\n';
  const le = Buffer.concat([Buffer.from([0xff,0xfe]), Buffer.from(text,'utf16le')]);
  const be = Buffer.from(le); be.swap16();
  const root = fixture(t, { 'scripts/le.ps1': le, 'scripts/be.ps1': be });
  const rows = discoverBoundaries(root);
  const executable = new URL(`./process-boundary-rust/target/debug/cave-process-boundary-rust${process.platform === "win32" ? ".exe" : ""}`, import.meta.url);
  for (const file of ['scripts/le.ps1','scripts/be.ps1']) {
    if (!existsSync(executable) && process.env.COVEN_BOUNDARY_REQUIRE_RUST !== "1") {
      assert.ok(rows.some(r => r.file === file && r.capability === 'powershell-parser-unavailable-or-stale')); continue;
    }
    assert.ok(rows.some(r => r.file === file && r.kind === 'call' && r.capability === 'powershell:command:start-process'), file);
    assert.ok(rows.some(r => r.file === file && r.kind === 'source-review'));
  }
  assert.notEqual(rows.find(r=>r.file==='scripts/le.ps1').sourceHash, rows.find(r=>r.file==='scripts/be.ps1').sourceHash);
});

test("Malformed PowerShell encodings remain explicit obligations rather than disappearing", (t) => {
  const root = fixture(t, {
    'scripts/odd.ps1': Buffer.from([0xff,0xfe,0x41]),
    'scripts/invalid.ps1': Buffer.from([0xc3,0x28]),
  });
  const rows = discoverBoundaries(root);
  for (const file of ['scripts/odd.ps1','scripts/invalid.ps1']) {
    assert.ok(rows.some(r => r.file === file && r.kind === 'source-review' && r.capability === 'powershell:source-encoding-unqualified'));
  }
  assert.equal(auditContracts(rows, unpackInventory(packInventory(rows))).unverified.length, rows.length);
});

test("all-not-applicable records cannot silently qualify runtime boundaries", () => {
  const row = { id: "src/a.ts:1:1:call:1", file: "src/a.ts", line: 1, column: 1, kind: "call", capability: "child_process.spawn", sourceHash: "a".repeat(64) };
  const contract = { status: "verified", owner: "synthetic-validator-fixture", reviewedSourceHash: row.sourceHash,
    dimensions: Object.fromEntries(["environment", "arguments", "deadline", "output", "cancellation", "descendants", "permissions", "paths"].map((name) => [name, { status: "not-applicable", reason: "Synthetic classification fixture only" }])),
  };
  assert.ok(auditContracts([row], [{ ...row, contract }]).invalid.some((message) => message.includes("boundary classification")));
  contract.classification = "boundary";
  assert.ok(auditContracts([row], [{ ...row, contract }]).invalid.some((message) => message.includes("behavior evidence")));
});

test("non-boundary classification needs separate evidence and cannot discharge unresolved discovery", () => {
  const row = { id: "src/a.ts:1:1:call:1", file: "src/a.ts", line: 1, column: 1, kind: "call", capability: "candidate-only", sourceHash: "a".repeat(64), dependencyHash: "b".repeat(64) };
  const contract = { status: "verified", classification: "not-a-boundary", owner: "synthetic-validator-fixture", reviewedSourceHash: row.sourceHash, reviewedDependencyHash: row.dependencyHash,
    dimensions: Object.fromEntries(["environment", "arguments", "deadline", "output", "cancellation", "descendants", "permissions", "paths"].map((name) => [name, { status: "not-applicable", reason: "Synthetic non-boundary fixture only" }])),
  };
  assert.ok(auditContracts([row], [{ ...row, contract }]).invalid.some((message) => message.includes("classification evidence")));
  contract.classificationEvidence = { reason: "Synthetic explicit source-review witness, not an actual production classification", test: "validator fixture", command: "node --test scripts/process-boundary-inventory.test.mjs", platform: "synthetic", receiptSha256: "c".repeat(64) };
  assert.equal(auditContracts([row], [{ ...row, contract }]).invalid.length, 0);
  contract.reviewedDependencyHash = "d".repeat(64);
  assert.ok(auditContracts([row], [{ ...row, contract }]).invalid.some((message) => message.includes("reviewed dependency hash")));
  contract.reviewedDependencyHash = row.dependencyHash;
  for (const kind of ["source-review", "dynamic-load", "symlink-review"]) {
    const unresolved = { ...row, kind };
    assert.ok(auditContracts([unresolved], [{ ...unresolved, contract }]).invalid.some((message) => message.includes("unresolved discovery obligation")), kind);
  }
});

test("closed literal and erased-type modules retain a distinct reviewable source witness", (t) => {
  const root = fixture(t, {
    "src/data.ts": 'export interface Shape { value: string } export type Mode = "a" | "b"; export const data = {label: "safe", values: [1, -2, null, true]} as const; export default ["static"];',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((row) => row.kind === "data-review" && row.capability === "javascript-closed-literal-source"));
  const emitted = ts.transpileModule(readFileSync(path.join(root, "src/data.ts"), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: true } }).outputText;
  const emittedRoot = fixture(t, { "src/emitted.js": emitted });
  assert.ok(discoverBoundaries(emittedRoot).some((row) => row.kind === "data-review"));

  assert.ok(!rows.some((row) => row.capability === "javascript-no-classified-capabilities"));
  assert.deepEqual(unpackInventory(packInventory(rows)).map((row) => row.kind), rows.map((row) => row.kind));
  assert.equal(auditContracts(rows, unpackInventory(packInventory(rows))).unverified.length, rows.length);
});

test("literal witnesses exclude executable metadata, shebangs, malformed bytes and parse recovery", (t) => {
  for (const variant of ["executable", "shebang", "bom-shebang", "encoding", "syntax", "js-types", "js-assertion"]) {
    const source = variant === "bom-shebang" ? '\uFEFF#!/usr/bin/env node\nexport const value = "safe";' : variant === "js-types" ? 'export interface Shape { value: string }' : variant === "js-assertion" ? 'export const value = 1 as const;' : variant === "shebang" ? '#!/usr/bin/env node\nexport const value = "safe";' : variant === "encoding" ? Buffer.concat([Buffer.from('export const value = "'), Buffer.from([255]), Buffer.from('";')]) : variant === "syntax" ? 'export const value = [;' : 'export const value = "safe";';
    const root = fixture(t, { [variant.startsWith("js-") ? "src/data.js" : "src/data.ts"]: source });
    if (variant === "executable") chmodSync(path.join(root, "src/data.ts"), 0o755);
    const rows = discoverBoundaries(root);
    assert.ok(!rows.some((row) => row.kind === "data-review"), variant);
    assert.ok(rows.some((row) => row.kind === "source-review"), variant);
  }
});

test("literal witnesses do not discharge functions, imports, spreads, getters or ambient values", (t) => {
  for (const source of [
    'export const value = () => process.getBuiltinModule("child_process").spawn("tool");',
    'export function value(input: string) { return input.replace("a", "b"); }',
    'import "./other"; export const value = 1;',
    'export const value = {...input};',
    'export const value = {get key() { return require("child_process"); }};',
    'export const value = {[compute()]: 1};',
    'export const value = ambient;',
    'export const value = {ambient};',
    'export const value = `${ambient}`;',
    'export {ambient};',
    '"use server"; export const value = 1;',
  ]) {
    const root = fixture(t, { "src/data.ts": source });
    assert.ok(!discoverBoundaries(root).some((row) => row.kind === "data-review"), source);
  }
});

test("closed literal source records require non-boundary disposition", () => {
  const row = { id: "src/data.ts:1:1:data-review:1", file: "src/data.ts", line: 1, column: 1, kind: "data-review", capability: "javascript-closed-literal-source", sourceHash: "a".repeat(64) };
  const contract = { status: "verified", classification: "boundary", owner: "synthetic-validator-fixture", reviewedSourceHash: row.sourceHash,
    dimensions: Object.fromEntries(["environment", "arguments", "deadline", "output", "cancellation", "descendants", "permissions", "paths"].map((name) => [name, { status: "not-applicable", reason: "Synthetic fixture only" }])),
  };
  assert.ok(auditContracts([row], [{ ...row, contract }]).invalid.some((message) => message.includes("literal-source disposition")));
});

test("compiler directives cannot hide delegation behind literal statements", (t) => {
  const amd = '/// <amd-dependency path="./launch" />\nexport const value = 1;';
  const emitted = ts.transpileModule(amd, { compilerOptions: { module: ts.ModuleKind.AMD } }).outputText;
  assert.match(emitted, /["']\.\/launch["']/);
  for (const directive of ['/// <amd-dependency path="./launch" />', '/// <amd-module name="chosen" />', '/// <reference path="./launch.ts" />', '/// <reference types="node" />', '/// <reference lib="esnext" />', '/// <reference no-default-lib="true" />', '/** @jsxImportSource ./launch */', '// @ts-nocheck']) {
    const root = fixture(t, { "src/data.ts": `${directive}\nexport const value = 1;`, "src/call.ts": `${directive}\nimport {spawn} from "node:child_process"; spawn("tool");` });
    const rows = discoverBoundaries(root);
    assert.ok(!rows.some((row) => row.kind === "data-review"), directive);
    for (const file of ["src/data.ts", "src/call.ts"]) assert.ok(rows.some((row) => row.file === file && row.kind === "source-review" && row.capability === "javascript-compiler-directive-delegation"), `${directive} ${file}`);
    assert.ok(rows.some((row) => row.kind === "call" && row.capability === "child_process.spawn"));
  }
});

test("global capability roots preserve builtin loaders, aliases and ambient constructors", (t) => {
  const root = fixture(t, {
    "src/global-process.ts": 'export function launch() { return globalThis.process.getBuiltinModule("child_process").spawn("tool"); }',
    "src/global-client.ts": 'import {launch as run} from "./global-process"; run();',
    "src/global-alias.ts": 'const root = globalThis; const { process: proc } = root; const load = proc.getBuiltinModule; load("net").connect("owned.sock");',
    "src/global-require.cjs": 'const load = global.require; load("child_process").execFile("tool", []);',
    "src/global-computed.ts": 'globalThis["process"]["getBuiltinModule"]("child_process")["spawn"]("tool");',
    "src/window-worker.ts": 'const root = window; new root.Worker("owned-worker.js");',
    "src/self-socket.ts": 'new self.WebSocket("wss://fixture.invalid");',
  });
  const rows = discoverBoundaries(root);
  for (const [file, capability] of [
    ["src/global-process.ts", "child_process.spawn"],
    ["src/global-alias.ts", "net.connect"],
    ["src/global-require.cjs", "child_process.execFile"],
    ["src/global-computed.ts", "child_process.spawn"],
    ["src/window-worker.ts", "ambient.Worker"],
    ["src/self-socket.ts", "ambient.WebSocket"],
  ]) assert.ok(rows.some((row) => row.file === file && row.kind === "call" && row.capability.includes(capability)), `${file}: ${capability}`);
  assert.ok(rows.some((row) => row.file === "src/global-client.ts" && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("child_process.spawn")));
});

test("dynamic global property acquisition remains an unresolved individual call", (t) => {
  const root = fixture(t, { "src/dynamic-global.ts": 'const root = globalThis; const acquire = root[name]; acquire("child_process");' });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((row) => row.file === "src/dynamic-global.ts" && row.kind === "call" && row.capability.includes("ambient-global.*")));
});

test("computed process loaders remain visible beside an independently classified boundary", (t) => {
  const root = fixture(t, {
    "src/mixed-global.ts": 'globalThis.process[method](moduleName).spawn("tool"); new window.Worker("owned.js");',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((row) => row.file === "src/mixed-global.ts" && row.kind === "dynamic-load" && row.capability === "unresolved-module"));
});

for (const operator of ["??", "||", "&&"]) test(`capability selection through ${operator} retains both alternatives`, (t) => {
  const root = fixture(t, {
    "src/fallback.ts": `import {execFile} from "node:child_process"; import {connect} from "node:net"; export function run() { (dependency ${operator} execFile)("tool", []); const selected = execFile ${operator} connect; selected("owned"); }`,
    "src/client.ts": 'import {run} from "./fallback"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((row) => row.file === "src/fallback.ts" && row.kind === "call" && row.capability === "child_process.execFile"));
  assert.ok(rows.some((row) => row.file === "src/fallback.ts" && row.kind === "call" && row.capability.includes("child_process.execFile") && row.capability.includes("net.connect")));
  assert.ok(rows.some((row) => row.file === "src/client.ts" && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("child_process.execFile")));
});

for (const operator of ["??=", "||=", "&&="]) test(`logical assignment ${operator} retains alias calls and capability storage`, (t) => {
  const root = fixture(t, {
    "src/assigned.ts": `import {spawn} from "node:child_process"; let selected = dependency; selected ${operator} spawn; (alternate ${operator} spawn)("other", []); export function run() { selected("tool", []); } options.run ${operator} spawn; new WebSocket("wss://fixture.invalid");`,
    "src/client.ts": 'import {run} from "./assigned"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.equal(rows.filter((row) => row.file === "src/assigned.ts" && row.kind === "call" && row.capability === "child_process.spawn").length, 2, "inline assignment call and later alias invocation are individual obligations");
  assert.ok(rows.some((row) => row.file === "src/assigned.ts" && row.kind === "source-review" && row.capability.startsWith("capability-storage-assignment:") && row.capability.includes("child_process.spawn")));
  assert.ok(rows.some((row) => row.file === "src/client.ts" && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("child_process.spawn")));
});

for (const operator of ["??", "||", "&&", "??=", "||=", "&&="]) test(`inline ${operator} wrapper selection reaches downstream consumers`, (t) => {
  const root = fixture(t, {
    "src/leaf.ts": 'import {spawn} from "node:child_process"; export function launch() { return spawn("owned", []); }',
    "src/middle.ts": `import {launch} from "./leaf"; let candidate; export function run() { (candidate ${operator} launch)(); }`,
    "src/client.ts": 'import {run} from "./middle"; run();',
  });
  const rows = discoverBoundaries(root);
  for (const file of ["src/middle.ts", "src/client.ts"]) assert.ok(rows.some((row) => row.file === file && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("child_process.spawn")), file);
});

test("comma-expression callees retain the final primitive and imported wrapper", (t) => {
  const root = fixture(t, {
    "src/indirect-eval.js": 'const run = (0, eval); run(input);',
    "src/leaf.ts": 'import {spawn} from "node:child_process"; export function launch() { return spawn("owned", []); }',
    "src/middle.ts": 'import {launch} from "./leaf"; import {execFile} from "node:child_process"; (0, execFile)("owned", []); export function run() { return (execFile("left-side", []), launch)(); }',
    "src/client.ts": 'import {run} from "./middle"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.equal(rows.filter((row) => row.file === "src/middle.ts" && row.kind === "call" && row.capability === "child_process.execFile").length, 2, "left-side invocation remains independently enumerated");
  assert.ok(rows.some((row) => row.file === "src/indirect-eval.js" && row.kind === "call" && row.capability === "ambient.eval"));
  for (const file of ["src/middle.ts", "src/client.ts"]) assert.ok(rows.some((row) => row.file === file && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("child_process.spawn")), file);
});

test("destructuring defaults retain primitive and imported-wrapper alternatives", (t) => {
  const root = fixture(t, {
    "src/leaf.ts": 'import {spawn} from "node:child_process"; export function launch() { return spawn("owned", []); }',
    "src/middle.ts": 'import {launch} from "./leaf"; import {execFile} from "node:child_process"; const {run = execFile} = options; run("owned", []); const {selected = launch} = options; export function dispatch() { selected(); }',
    "src/client.ts": 'import {dispatch} from "./middle"; dispatch();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((row) => row.file === "src/middle.ts" && row.kind === "call" && row.capability === "child_process.execFile"));
  for (const file of ["src/middle.ts", "src/client.ts"]) assert.ok(rows.some((row) => row.file === file && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("child_process.spawn")), file);
});

for (const [form, body] of Object.entries({
  object: 'const {selected = launch, primitive = execFile} = options; primitive("owned", []); export function dispatch(){ selected(); }',
  array: 'const [selected = launch, primitive = execFile] = options; primitive("owned", []); export function dispatch(){ selected(); }',
  parameter: 'function invoke(primitive = execFile){ primitive("owned", []); } invoke(); export function dispatch(selected = launch){ selected(); }',
  objectParameter: 'function invoke({primitive = execFile} = {}){ primitive("owned", []); } invoke(); export function dispatch({selected = launch} = {}){ selected(); }',
  shorthandAssignment: 'let selected, primitive; ({selected = launch, primitive = execFile} = options); primitive("owned", []); export function dispatch(){ selected(); }',
  renamedAssignment: 'let selected, primitive; ({run: selected = launch, exec: primitive = execFile} = options); primitive("owned", []); export function dispatch(){ selected(); }',
  arrayAssignment: 'let selected, primitive; [selected = launch, primitive = execFile] = options; primitive("owned", []); export function dispatch(){ selected(); }',
  nested: 'const {container: {selected = launch, primitive = execFile} = {}} = options; primitive("owned", []); export function dispatch(){ selected(); }',
})) test(`default form ${form} retains primitive and wrapper calls`, (t) => {
  const root = fixture(t, {
    "src/leaf.ts": 'import {spawn} from "node:child_process"; export function launch(){ return spawn("owned", []); }',
    "src/middle.ts": 'import {launch} from "./leaf"; import {execFile} from "node:child_process"; ' + body,
    "src/client.ts": 'import {dispatch} from "./middle"; dispatch();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((row) => row.file === "src/middle.ts" && row.kind === "call" && row.capability.includes("child_process.execFile")), form);
  for (const file of ["src/middle.ts", "src/client.ts"]) assert.ok(rows.some((row) => row.file === file && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("child_process.spawn")), `${form}: ${file}`);
});

for (const operation of ["apply", "construct"]) test(`Reflect.${operation} retains individual primitive and downstream wrapper calls`, (t) => {
  const root = fixture(t, {
    "src/leaf.ts": 'import {spawn} from "node:child_process"; export function launch(){ return spawn("owned", []); }',
    "src/middle.ts": `import {launch} from "./leaf"; import {execFile} from "node:child_process"; Reflect.${operation}(execFile, ${operation === "apply" ? 'null, ' : ''}["owned", []]); export function dispatch(){ return Reflect.${operation}(launch, ${operation === "apply" ? 'null, ' : ''}[]); }`,
    "src/client.ts": 'import {dispatch} from "./middle"; dispatch();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((row) => row.file === "src/middle.ts" && row.kind === "call" && row.capability.includes("child_process.execFile")), "Reflect invocation needs its own primitive call obligation");
  for (const file of ["src/middle.ts", "src/client.ts"]) assert.ok(rows.some((row) => row.file === file && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("child_process.spawn")), file);
});

test("Reflect aliases retain global computed acquisition and alternate callable capabilities", (t) => {
  const root = fixture(t, { "src/reflect.ts": 'import {spawn, execFile} from "node:child_process"; const reflection = globalThis.Reflect; const invoke = reflection["apply"] || spawn; invoke(execFile, null, ["owned", []]);' });
  const rows = discoverBoundaries(root);
  const calls = rows.filter((row) => row.file === "src/reflect.ts" && row.kind === "call");
  assert.ok(calls.some((row) => row.capability.includes("child_process.execFile") && row.capability.includes("child_process.spawn")));
});

test("Reflect invocation propagates returned loaders and endpoint handles", (t) => {
  const root = fixture(t, { "src/acquire.ts": 'Reflect.apply(require, null, ["node:child_process"]).spawn("owned", []); Reflect.apply(require, null, [moduleName]); import {createServer} from "node:net"; Reflect.apply(createServer, null, []).listen("fixture.sock");' });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((row) => row.kind === "call" && row.capability.includes("child_process.spawn")));
  assert.ok(rows.some((row) => row.kind === "dynamic-load" && row.capability === "unresolved-module"));
  assert.ok(rows.some((row) => row.kind === "call" && row.capability.includes("net.createServer().listen")));
});

for (const [name, source] of Object.entries({
  direct: 'fetch("https://fixture.invalid");',
  global: 'globalThis.fetch("https://fixture.invalid");',
  alias: 'const request = globalThis["fetch"]; request("https://fixture.invalid");',
  bound: 'const request = fetch.bind(globalThis); request("https://fixture.invalid");',
  reflected: 'Reflect.apply(globalThis.fetch, null, ["https://fixture.invalid"]);',
})) test(`ambient fetch ${name} has an individual network call obligation`, (t) => {
  const root = fixture(t, { "src/request.ts": source });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some((row) => row.file === "src/request.ts" && row.kind === "call" && row.capability.includes("ambient.fetch")));
});

test("ambient fetch wrappers propagate through an exported barrel to the caller", (t) => {
  const root = fixture(t, {
    "src/request.ts": 'export async function request(url) { return fetch(url); }',
    "src/index.ts": 'export {request as readRemote} from "./request";',
    "src/client.ts": 'import {readRemote} from "./index"; export function load(){ return readRemote("https://fixture.invalid"); }',
    "src/consumer.ts": 'import {load} from "./client"; load();',
  });
  const rows = discoverBoundaries(root);
  for (const file of ["src/client.ts", "src/consumer.ts"]) assert.ok(rows.some((row) => row.file === file && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("ambient.fetch")), file);
});


function receiptFixture(t) {
  const base = fixture(t, {}), root = path.join(base, "owned review 工具");
  mkdirSync(path.join(root, "src"), { recursive: true });
  writeFileSync(path.join(root, "src/probe.ts"), 'import {spawn} from "node:child_process"; spawn("owned-fixture");');
  const rows = discoverBoundaries(root);
  const recorded = rows.map((row) => ({ ...row, contract: { status: "unverified", reason: "Synthetic schema fixture only" } }));
  const row = recorded.find((row) => row.kind === "call" && row.capability === "child_process.spawn"); assert.ok(row);
  const receipt = { sourceSha256: { [row.file]: row.sourceHash }, record: { id: row.id, file: row.file, sourceHash: row.sourceHash, dependencyHash: row.dependencyHash } };
  const relative = "docs/superpowers/evidence/fixture.json", filename = path.join(root, relative);
  mkdirSync(path.dirname(filename), { recursive: true });
  const proof = { status: "verified", reason: "Synthetic schema test, not production behavior", test: "receipt binding fixture", command: "node --test fixture", platform: "synthetic", receipt: relative, receiptSha256: "" };
  const write = () => { const bytes = Buffer.from(JSON.stringify(receipt)); writeFileSync(filename, bytes); proof.receiptSha256 = createHash("sha256").update(bytes).digest("hex"); };
  write();
  row.contract = { status: "verified", classification: "boundary", owner: "synthetic-validator-fixture", reviewedSourceHash: row.sourceHash, reviewedDependencyHash: row.dependencyHash,
    dimensions: Object.fromEntries(["environment", "arguments", "deadline", "output", "cancellation", "descendants", "permissions", "paths"].map((name) => [name, name === "arguments" ? proof : { status: "not-applicable", reason: "Synthetic schema fixture" }])) };
  return { root, row, rows, recorded, proof, receipt, filename, write, audit: () => auditContracts(rows, recorded, { evidenceRoot: root }) };
}
const receiptRejected = (h) => assert.ok(h.audit().invalid.some((reason) => reason.includes("receipt")));

test("verified receipt binding rejects a missing evidence file", (t) => { const h = receiptFixture(t); rmSync(h.filename); receiptRejected(h); });
test("verified receipt binding rejects changed bytes despite unchanged hash text", (t) => { const h = receiptFixture(t); writeFileSync(h.filename, "{}"); receiptRejected(h); });
test("verified receipt binding rejects an unrelated source hash", (t) => { const h = receiptFixture(t); h.receipt.sourceSha256[h.row.file] = "0".repeat(64); h.write(); receiptRejected(h); });
test("verified receipt binding rejects a stale dependency record", (t) => { const h = receiptFixture(t); h.receipt.record.dependencyHash = "0".repeat(64); h.write(); receiptRejected(h); });
test("verified receipt binding rejects traversal outside its evidence directory", (t) => { const h = receiptFixture(t); h.proof.receipt = "../../outside.json"; receiptRejected(h); });
test("verified receipt binding rejects a symlink file", (t) => { const h = receiptFixture(t); const retained = path.join(h.root, "retained.json"); renameSync(h.filename, retained); symlinkSync(retained, h.filename); receiptRejected(h); });
test("verified receipt binding rejects a symlink evidence ancestor", (t) => { const h = receiptFixture(t); const retained = path.join(h.root, "retained-docs"); renameSync(path.join(h.root, "docs"), retained); symlinkSync(retained, path.join(h.root, "docs"), "dir"); receiptRejected(h); });
test("verified receipt binding rejects an oversized evidence file", (t) => { const h = receiptFixture(t); writeFileSync(h.filename, Buffer.alloc(8 * 1024 * 1024 + 1)); receiptRejected(h); });
test("verified receipt binding rejects a FIFO without opening it", (t) => { const h = receiptFixture(t); rmSync(h.filename); const made = spawnSync("/usr/bin/mkfifo", [h.filename], { encoding: "utf8", timeout: 1000 }); assert.equal(made.status, 0); receiptRejected(h); });
test("verified receipt binding rejects a hard-linked evidence file", (t) => { const h = receiptFixture(t); linkSync(h.filename, path.join(h.root, "second-link.json")); receiptRejected(h); });
test("verified receipt binding rejects invalid JSON with a matching byte hash", (t) => { const h = receiptFixture(t); const bytes = Buffer.from("not JSON"); writeFileSync(h.filename, bytes); h.proof.receiptSha256 = createHash("sha256").update(bytes).digest("hex"); receiptRejected(h); });
test("non-boundary classification also requires its receipt bytes", (t) => { const h = receiptFixture(t); h.row.contract.classification = "not-a-boundary"; h.row.contract.classificationEvidence = h.proof; for (const name of Object.keys(h.row.contract.dimensions)) h.row.contract.dimensions[name] = { status: "not-applicable", reason: "Synthetic schema fixture" }; rmSync(h.filename); receiptRejected(h); });
test("verified receipt binding accepts exact source and dependency evidence in an unusual root path", (t) => { const h = receiptFixture(t); assert.deepEqual(h.audit().invalid, []); });


test("verified receipt binding rejects mutation during descriptor reading", (t) => {
  const h = receiptFixture(t), read = fs.readSync; let changed = false;
  try {
    fs.readSync = (...args) => { const count = read(...args); if (!changed) { changed = true; writeFileSync(h.filename, "{}"); } return count; };
    syncBuiltinESMExports();
    receiptRejected(h); assert.equal(changed, true);
  } finally { fs.readSync = read; syncBuiltinESMExports(); }
});

test("verified receipt binding rejects ancestor replacement before reading bytes", (t) => {
  const h = receiptFixture(t), open = fs.openSync, read = fs.readSync; let changed = false, reads = 0;
  try {
    fs.openSync = (...args) => {
      if (String(args[0]) === h.filename && !changed) { changed = true; const retained = path.join(h.root, "replaced-docs"); renameSync(path.join(h.root, "docs"), retained); symlinkSync(retained, path.join(h.root, "docs"), "dir"); }
      return open(...args);
    };
    fs.readSync = (...args) => { reads++; return read(...args); };
    syncBuiltinESMExports();
    receiptRejected(h); assert.equal(changed, true); assert.equal(reads, 0);
  } finally { fs.openSync = open; fs.readSync = read; syncBuiltinESMExports(); }
});

test("verified receipt binding rechecks repeated references after bytes change", (t) => {
  const h = receiptFixture(t), close = fs.closeSync; let changed = false;
  h.row.contract.dimensions.environment = { ...h.proof };
  try {
    fs.closeSync = (...args) => { const result = close(...args); if (!changed) { changed = true; writeFileSync(h.filename, "{}"); } return result; };
    syncBuiltinESMExports();
    receiptRejected(h); assert.equal(changed, true);
  } finally { fs.closeSync = close; syncBuiltinESMExports(); }
});

test("verified receipt binding rejects a conflicting record file", (t) => {
  const h = receiptFixture(t); h.receipt.record.file = "src/unrelated.ts"; h.write(); receiptRejected(h);
});

for (const name of ["node_modules", "__pycache__", ".git"]) test(`reserved directory name ${name} cannot hide a regular source file`, (t) => {
  const root = fixture(t, { [`scripts/${name}`]: '#!/bin/sh\nexec node\n' });
  assert.ok(discoverBoundaries(root).some(row => row.file === `scripts/${name}`), "Every non-directory source keeps discovery obligations");
});
for (const name of ["node_modules", "__pycache__"]) test(`nested ${name} source trees remain individually discoverable`, (t) => {
  const file = `src/owned/${name}/launch.ts`;
  const root = fixture(t, { [file]: 'import {spawn} from "node:child_process"; export const run = () => spawn("owned-not-executed");', "src/client.ts": `import {run} from "./owned/${name}/launch"; run();` });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === file && row.kind === "call" && row.capability === "child_process.spawn"));
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.includes("local-wrapper:") && row.capability.includes("child_process.spawn")));
});
for (const targetPath of ["src/node_modules", "scripts/__pycache__", "src/.git", "src-tauri/target", "scripts/process-boundary-rust/target"]) test(`excluded-looking symlink ${targetPath} retains a no-follow obligation`, (t) => {
  const root = fixture(t, { "src/owned-target/launch.ts": 'import {spawn} from "node:child_process"; spawn("owned-not-executed");' });
  mkdirSync(path.dirname(path.join(root, targetPath)), { recursive: true }); symlinkSync(path.join(root, "src/owned-target"), path.join(root, targetPath), "dir");
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === targetPath && row.kind === "symlink-review"));
  assert.ok(!rows.some(row => row.file.startsWith(targetPath + "/")), "Target contents must not be traversed through the link");
});
for (const file of ["src-tauri/target", "scripts/process-boundary-rust/target"]) test(`generated build path ${file} excludes only a directory`, (t) => {
  const root = fixture(t, { [file]: '#!/bin/sh\nexec node\n' });
  assert.ok(discoverBoundaries(root).some(row => row.file === file));
});
test("nested Git metadata is explicit unresolved coverage without reading its contents", (t) => {
  const root = fixture(t, { "src/owned/.git/hooks/launch": '#!/bin/sh\nexec owned-not-executed\n' });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/owned/.git" && row.kind === "source-review" && row.capability === "unread-git-metadata-directory"));
  assert.ok(!rows.some(row => row.file.startsWith("src/owned/.git/")));
  assert.ok(auditContracts(rows, unpackInventory(packInventory(rows))).unverified.length > 0);
});
test("canonical generated build directories remain outside authoritative source traversal", (t) => {
  const root = fixture(t, { "src/keep.ts": "export {};", "src-tauri/target/generated.ts": 'throw new Error("Not an authoritative source unit");', "scripts/process-boundary-rust/target/generated.ts": 'throw new Error("Not an authoritative source unit");' });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/keep.ts"));
  assert.ok(!rows.some(row => row.file.startsWith("src-tauri/target/") || row.file.startsWith("scripts/process-boundary-rust/target/")));
});

for (const replacement of ["symlink", "regular", "fifo"]) test(`source admission rejects ${replacement} replacement after initial stat`, (t) => {
  const root = fixture(t, { "src/source.ts": 'export const value = "before";' });
  const filename = path.join(root, "src/source.ts"), retained = path.join(root, "retained.ts"), outside = path.join(root, "outside.ts");
  writeFileSync(outside, 'import {spawn} from "node:child_process"; spawn("owned-not-executed");');
  const stat = fs.lstatSync, read = fs.readFileSync; let swapped = false, unsafePathRead = false;
  try {
    fs.lstatSync = (...args) => {
      const result = stat(...args);
      if (String(args[0]) === filename && !swapped && result.isFile()) {
        swapped = true; renameSync(filename, retained);
        if (replacement === "symlink") symlinkSync(outside, filename);
        else if (replacement === "regular") writeFileSync(filename, readFileSync(outside));
        else { const made = spawnSync("/usr/bin/mkfifo", [filename], { encoding: "utf8", timeout: 1000, maxBuffer: 64 * 1024, cwd: root, env: { PATH: "/usr/bin:/bin", LANG: "C", LC_ALL: "C" } }); assert.equal(made.status, 0); }
      }
      return result;
    };
    fs.readFileSync = (...args) => {
      if (String(args[0]) === filename && swapped && replacement === "fifo") { unsafePathRead = true; throw new Error("Owned fixture prevented a blocking FIFO path read"); }
      return read(...args);
    };
    syncBuiltinESMExports();
    assert.throws(() => discoverBoundaries(root));
    assert.equal(swapped, true); assert.equal(unsafePathRead, false, "A changed source must not reach a potentially blocking path read");
  } finally { fs.lstatSync = stat; fs.readFileSync = read; syncBuiltinESMExports(); }
});
for (const mutation of ["growth", "truncation"]) test(`source admission rejects ${mutation} during reading and closes its descriptor`, (t) => {
  const root = fixture(t, { "src/source.ts": 'export const value = "before";' }), filename = path.join(root, "src/source.ts");
  const readFile = fs.readFileSync, read = fs.readSync, open = fs.openSync, close = fs.closeSync; let mutated = false, sourceDescriptor; const opened = new Set();
  const mutate = () => { if (mutated) return; mutated = true; writeFileSync(filename, mutation === "growth" ? 'export const value = "before";\nimport {spawn} from "node:child_process"; spawn("owned-not-executed");' : ""); };
  try {
    fs.openSync = (...args) => { const descriptor = open(...args); if (String(args[0]) === filename) { sourceDescriptor = descriptor; opened.add(descriptor); } return descriptor; };
    fs.closeSync = (...args) => { const result = close(...args); opened.delete(args[0]); return result; };
    fs.readFileSync = (...args) => { const bytes = readFile(...args); if (String(args[0]) === filename) mutate(); return bytes; };
    fs.readSync = (...args) => { const count = read(...args); if (args[0] === sourceDescriptor && count > 0) mutate(); return count; };
    syncBuiltinESMExports();
    assert.throws(() => discoverBoundaries(root)); assert.equal(mutated, true); assert.equal(opened.size, 0);
  } finally { fs.readFileSync = readFile; fs.readSync = read; fs.openSync = open; fs.closeSync = close; syncBuiltinESMExports(); }
});
test("source admission retains stable hard-linked regular source bytes", (t) => {
  const text = 'export const value = "owned";', root = fixture(t, { "src/source.ts": text });
  linkSync(path.join(root, "src/source.ts"), path.join(root, "retained.ts"));
  assert.ok(discoverBoundaries(root).some(row => row.file === "src/source.ts" && row.sourceHash === createHash("sha256").update(text).digest("hex")));
});

function parserReplyFixture(t, language, makeReply, assertion) {
  const python = language === "python";
  const root = fixture(t, python ? { "scripts/one.py": "import subprocess\nsubprocess.run(['owned-not-executed'])\n", "scripts/two.py": "import socket\n" } : { "src-tauri/one.rs": "fn run() {}", "src-tauri/two.rs": "fn other() {}" });
  const original = childProcess.execFileSync; let calls = 0, settings;
  try {
    childProcess.execFileSync = (file, args, options) => {
      assert.ok(python ? String(args?.[1]).endsWith("process-boundary-python.py") : String(file).includes("cave-process-boundary-rust"));
      calls++; const inputs = JSON.parse(options.input); settings = { encoding: options.encoding, stdio: options.stdio, shell: options.shell, timeout: options.timeout, maxBuffer: options.maxBuffer, args };
      const rows = inputs.map(unit => ({ file: unit.file, line: 1, column: 1, kind: "call", capability: "owned.parser.工具" }));
      const reply = python ? rows : { schemaVersion: 1, parserSource: readFileSync(new URL("./process-boundary-rust/src/main.rs", import.meta.url), "utf8"), parserManifest: readFileSync(new URL("./process-boundary-rust/Cargo.toml", import.meta.url), "utf8"), parserLock: readFileSync(new URL("./process-boundary-rust/Cargo.lock", import.meta.url), "utf8"), rows };
      const value = makeReply(reply); const bytes = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
      return options.encoding === "utf8" ? bytes.toString("utf8") : bytes;
    };
    syncBuiltinESMExports(); const rows = discoverBoundaries(root); assert.equal(calls, 1); assertion(rows, settings);
  } finally { childProcess.execFileSync = original; syncBuiltinESMExports(); }
}
for (const fault of ["empty", "partial", "object", "unknown-file", "line", "column", "kind", "capability", "null-row", "review-metadata"]) test(`Python parser ${fault} reply retains every source as unresolved atomically`, (t) => {
  parserReplyFixture(t, "python", rows => {
    if (fault === "empty") return [];
    if (fault === "partial") return rows.slice(0, 1);
    if (fault === "object") return { rows };
    if (fault === "null-row") return [rows[0], null];
    const bad = { ...rows[1] };
    if (fault === "unknown-file") bad.file = "outside.py";
    if (fault === "line") bad.line = 0;
    if (fault === "column") bad.column = 0.5;
    if (fault === "kind") bad.kind = "data-review";
    if (fault === "capability") bad.capability = { operation: "unqualified" };
    if (fault === "review-metadata") { bad.id = "untrusted-id"; bad.contract = { status: "verified" }; }
    return [rows[0], bad];
  }, rows => {
    assert.deepEqual(rows.map(row => row.file).sort(), ["scripts/one.py", "scripts/two.py"]);
    assert.ok(rows.every(row => row.kind === "source-review" && row.capability === "python-parser-unavailable-or-failed"));
    assert.ok(rows.every(row => !Object.hasOwn(row, "contract")));
  });
});
for (const language of ["python", "rust"]) test(`${language} parser refuses malformed UTF8 before JSON admission`, (t) => {
  parserReplyFixture(t, language, reply => {
    const rows = Array.isArray(reply) ? reply : reply.rows; rows[0].capability = "UTF_FAULT";
    const serialized = JSON.stringify(reply), at = serialized.indexOf("UTF_FAULT");
    return Buffer.concat([Buffer.from(serialized.slice(0, at)), Buffer.from([0xff]), Buffer.from(serialized.slice(at + "UTF_FAULT".length))]);
  }, rows => { assert.equal(rows.length, 2); assert.ok(rows.every(row => row.kind === "source-review" && row.capability.includes("parser-unavailable"))); });
});
for (const metadata of ["id", "sourceHash", "dependencyHash", "contract"]) test(`Rust parser cannot supply authoritative ${metadata} fields`, () => {
  const inputs = [{ file: "owned.rs", sourceHash: "owned-source" }], identity = { parserSource: "owned-parser", parserManifest: "owned-manifest", parserLock: "owned-lock" };
  const row = { file: "owned.rs", line: 1, column: 1, kind: "call", capability: "rust:owned", [metadata]: metadata === "contract" ? { status: "verified" } : "untrusted" };
  assert.throws(() => validateRustParserReply({ schemaVersion: 1, ...identity, rows: [row] }, inputs, identity));
});
for (const language of ["python", "rust"]) test(`${language} parser preserves complete Unicode candidates with bounded private byte transport`, (t) => {
  parserReplyFixture(t, language, reply => reply, (rows, settings) => {
    assert.equal(rows.length, 2); assert.ok(rows.every(row => row.kind === "call" && row.capability === "owned.parser.工具" && /^[a-f0-9]{64}$/.test(row.sourceHash)));
    assert.equal(settings.encoding, undefined); assert.deepEqual(settings.stdio, ["pipe", "pipe", "pipe"]);
    assert.equal(settings.shell, false); assert.equal(settings.timeout, 10000); assert.equal(settings.maxBuffer, 8 * 1024 * 1024);
  });
});

for (const [name, body] of Object.entries({
  promise: 'export function run(){ return new Promise(resolve => { spawn("never-executed", []); resolve(); }); }',
  delegated: 'export function run(){ return schedule(() => spawn("never-executed", [])); }',
  named: 'const task = () => spawn("never-executed", []); export function run(){ return schedule(task); }',
  constructor: 'export function run(){ return new Executor(() => spawn("never-executed", [])); }',
  alternatives: 'export function run(){ return schedule(condition ? () => spawn("never-executed", []) : () => connect("never-connected")); }',
})) test(`callback-delegating wrapper ${name} retains consumer capability`, (t) => {
  const root = fixture(t, {
    "src/executor.ts": `import {spawn} from "node:child_process"; import {connect} from "node:net"; ${body}`,
    "src/client.ts": 'import {run} from "./executor"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("child_process.spawn")));
  if (name === "alternatives") assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.includes("net.connect")));
});

for (const [name, source] of Object.entries({
  named: 'import type {Shape} from "./danger"; export type Input = Shape;',
  namespace: 'import type * as Types from "./danger"; export type Input = Types.Shape;',
  importEquals: 'import type Child from "node:child_process"; export type Input = typeof Child;',
  requireAlias: 'import type Child = require("node:child_process"); export type Input = typeof Child;',
  reexport: 'export type {Shape} from "./danger";',
  exportStar: 'export type * from "./danger";',
})) test(`explicit type-only ${name} retains a closed data review without runtime imports`, (t) => {
  const root = fixture(t, {
    "src/types.ts": source,
    "src/danger.ts": 'import {spawn} from "node:child_process"; spawn("never-executed", []); export type Shape = {x: string};',
  });
  const rows = discoverBoundaries(root);
  const own = rows.filter(row => row.file === "src/types.ts");
  assert.equal(own.length, 1);
  assert.equal(own[0].kind, "data-review");
  assert.equal(own[0].capability, "javascript-closed-literal-source");
  assert.ok(rows.some(row => row.file === "src/danger.ts" && row.capability === "child_process.spawn"));
  for (const verbatimModuleSyntax of [false, true]) {
    const emitted = ts.transpileModule(source, { fileName: "types.ts", compilerOptions: { module: ts.ModuleKind.ESNext, verbatimModuleSyntax } });
    const ast = ts.createSourceFile("emitted.mjs", emitted.outputText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    assert.equal(ast.statements.length, 1);
    assert.ok(ts.isExportDeclaration(ast.statements[0]));
    assert.equal(ast.statements[0].moduleSpecifier, undefined);
    assert.equal(ast.statements[0].exportClause.elements.length, 0);
  }
});

for (const [name, source] of Object.entries({
  sideEffect: 'import "./danger"; export type Input = string;',
  emptyImport: 'import {} from "./danger"; export type Input = string;',
  mixedImport: 'import {type Shape} from "./danger"; export type Input = Shape;',
  mixedExport: 'export {type Shape} from "./danger";',
  runtimeExportStar: 'export * from "./danger";',
  executable: 'import type {Shape} from "./danger"; export function build(): Shape { return {x: "value"}; }',
  class: 'import type {Shape} from "./danger"; export class Value { field: Shape; }',
  compilerDirective: '/// <reference path="./danger.ts" />\nimport type {Shape} from "./danger"; export type Input = Shape;',
})) test(`type-only review control ${name} remains unresolved`, (t) => {
  const root = fixture(t, { "src/types.ts": source, "src/danger.ts": 'export type Shape = {x: string};' });
  const rows = discoverBoundaries(root).filter(row => row.file === "src/types.ts");
  assert.ok(rows.length > 0);
  assert.ok(!rows.some(row => row.kind === "data-review"));
  assert.ok(auditContracts(rows, unpackInventory(packInventory(rows))).unverified.length > 0);
});

test("type-only syntax in JavaScript cannot obtain a closed data review", (t) => {
  const root = fixture(t, { "src/invalid.js": 'import type {Shape} from "./danger"; export type Input = Shape;' });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/invalid.js" && row.kind === "source-review"));
  assert.ok(!rows.some(row => row.kind === "data-review"));
});

for (const [name, body] of Object.entries({
  inlineObject: 'export function run(){ return register({ready: () => spawn("never-executed", [])}); }',
  namedObject: 'const options = {ready: () => spawn("never-executed", [])}; export function run(){ return register(options); }',
  nestedArray: 'export function run(){ return register([{callbacks: [() => spawn("never-executed", [])]}]); }',
  method: 'export function run(){ return register({ready(){ spawn("never-executed", []); }}); }',
  getter: 'export function run(){ return register({get ready(){ return spawn("never-executed", []); }}); }',
  callSpread: 'const callbacks = [() => spawn("never-executed", [])]; export function run(){ return register(...callbacks); }',
  objectSpread: 'const options = {ready: () => spawn("never-executed", [])}; export function run(){ return register({...options}); }',
  shorthand: 'const ready = () => spawn("never-executed", []); export function run(){ return register({ready}); }',
})) test(`container-delegating wrapper ${name} retains consumer capability`, (t) => {
  const root = fixture(t, {
    "src/container.ts": `import {spawn} from "node:child_process"; ${body}`,
    "src/client.ts": 'import {run} from "./container"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("child_process.spawn")));
});

for (const [name, body] of Object.entries({
  literal: 'export function run(){ return register({ready: "spawn(not-a-call)", nested: ["data"]}); }',
  unpassed: 'export function run(){ const unused = [() => spawn("never-executed", [])]; return "data"; }',
})) test(`container delegation control ${name} does not invent a consumer process call`, (t) => {
  const root = fixture(t, {
    "src/container.ts": `import {spawn} from "node:child_process"; ${body}`,
    "src/client.ts": 'import {run} from "./container"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(!rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.includes("child_process.spawn")));
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "source-review"));
});

for (const [name, body] of Object.entries({
  inlineObject: 'export function run(){ return ({execute: () => spawn("never-executed", [])}).execute(); }',
  namedObject: 'const handlers = {execute: () => spawn("never-executed", [])}; export function run(){ return handlers.execute(); }',
  namedArray: 'const handlers = [() => spawn("never-executed", [])]; export function run(){ return handlers[0](); }',
  dynamicIndex: 'const handlers = {execute: () => spawn("never-executed", [])}; export function run(){ return handlers[selected](); }',
  alias: 'const handlers = {execute: () => spawn("never-executed", [])}; const alias = handlers; export function run(){ return alias.execute(); }',
  importedDefault: 'import handlers from "./facade"; export function run(){ return handlers.execute(); }',
  importedNamed: 'import {handlers} from "./facade"; export function run(){ return handlers["execute"](); }',
  inlineArray: 'export function run(){ return ([() => spawn("never-executed", [])])[0](); }',
})) test(`container member dispatch ${name} retains imported consumer capability`, (t) => {
  const root = fixture(t, {
    "src/dispatch.ts": `import {spawn} from "node:child_process"; ${body}`,
    "src/facade.ts": 'import {spawn} from "node:child_process"; export const handlers = {execute: () => spawn("never-executed", [])}; export default handlers;',
    "src/client.ts": 'import {run} from "./dispatch"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("child_process.spawn")));
});

test("container member control preserves the exact namespace primitive", (t) => {
  const root = fixture(t, {
    "src/dispatch.ts": 'import * as cp from "node:child_process"; export function run(){ return cp.spawn("never-executed", []); }',
    "src/client.ts": 'import {run} from "./dispatch"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/dispatch.ts" && row.kind === "call" && row.capability === "child_process.spawn"));
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.includes("child_process.spawn")));
});

test("container member control does not turn literal metadata into a process", (t) => {
  const root = fixture(t, {
    "src/dispatch.ts": 'const data = {label: "spawn(not-a-call)"}; export function run(){ return data.label; }',
    "src/client.ts": 'import {run} from "./dispatch"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(!rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.includes("child_process")));
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "source-review"));
});

test("member reference lists stay bounded before propagation limits", () => {
  const depth = 12;
  const chain = ["root", ...Array.from({length: depth}, (_, i) => `member${i}`)].join(".");
  const ast = ts.createSourceFile("src/chain.ts", `${chain}();`, ts.ScriptTarget.Latest, true);
  const model = javascriptModuleFacts("src/chain.ts", ast, new Map(), () => new Set(), node => node.expression);
  assert.equal(model.calls.length, 1);
  const refs = model.calls[0].refs;
  assert.ok(refs.length <= 2 * (depth + 1), `Reference count ${refs.length} exceeds the bounded chain size`);
  assert.ok(refs.includes("symbol:root"));
  assert.ok(refs.includes(`symbol:${chain}`));
  assert.ok(!refs.includes("symbol:root.member11"), "Do not manufacture subsequence projections");
});

for (const [name, body] of Object.entries({
  object: 'const handlers = {execute: () => spawn("never-executed", [])}; const {execute: command} = handlers; export function run(){ return command(); }',
  array: 'const handlers = [() => spawn("never-executed", [])]; const [command] = handlers; export function run(){ return command(); }',
  nested: 'const handlers = {nested: {execute: () => spawn("never-executed", [])}}; const {nested: {execute: command}} = handlers; export function run(){ return command(); }',
  objectAssignment: 'const handlers = {execute: () => spawn("never-executed", [])}; let command; ({execute: command} = handlers); export function run(){ return command(); }',
  arrayAssignment: 'const handlers = [() => spawn("never-executed", [])]; let command; [command] = handlers; export function run(){ return command(); }',
  objectRest: 'const handlers = {execute: () => spawn("never-executed", [])}; const {unused, ...rest} = handlers; export function run(){ return rest.execute(); }',
  arrayRest: 'const handlers = ["data", () => spawn("never-executed", [])]; const [, ...rest] = handlers; export function run(){ return rest[0](); }',
  importedDefault: 'import handlers from "./facade"; const {execute: command} = handlers; export function run(){ return command(); }',
})) test(`container destructuring ${name} retains imported consumer capability`, (t) => {
  const root = fixture(t, {
    "src/destructure.ts": `import {spawn} from "node:child_process"; ${body}`,
    "src/facade.ts": 'import {spawn} from "node:child_process"; export default {execute: () => spawn("never-executed", [])};',
    "src/client.ts": 'import {run} from "./destructure"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("child_process.spawn")));
});

test("container destructuring control preserves namespace primitive binding", (t) => {
  const root = fixture(t, {
    "src/destructure.ts": 'import * as cp from "node:child_process"; const {spawn: launch} = cp; export function run(){ return launch("never-executed", []); }',
    "src/client.ts": 'import {run} from "./destructure"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/destructure.ts" && row.kind === "call" && row.capability === "child_process.spawn"));
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.includes("child_process.spawn")));
});

test("container destructuring control keeps literal metadata non-process", (t) => {
  const root = fixture(t, {
    "src/destructure.ts": 'const data = {label: "spawn(not-a-call)"}; const {label: value} = data; export function run(){ return value; }',
    "src/client.ts": 'import {run} from "./destructure"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(!rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.includes("child_process")));
});

test("nested binding reference lists stay bounded with base retention", () => {
  const depth = 12;
  let binding = "selected";
  for (let i = depth - 1; i >= 0; i--) binding = `{member${i}: ${binding}}`;
  const ast = ts.createSourceFile("src/binding.ts", `const ${binding} = root; selected();`, ts.ScriptTarget.Latest, true);
  const model = javascriptModuleFacts("src/binding.ts", ast, new Map(), () => new Set(), node => node.expression);
  const refs = model.edges.filter(([from]) => from === "symbol:selected").map(([, target]) => target);
  assert.ok(refs.length <= 2 * (depth + 1), `Binding reference count ${refs.length} exceeds the chain bound`);
  assert.ok(refs.includes("symbol:root"));
  assert.ok(refs.includes(["symbol:root", ...Array.from({length: depth}, (_, i) => `member${i}`)].join(".")));
});

for (const [name, body] of Object.entries({
  direct: 'import * as actions from "./commands"; export function run(){ return actions[selected](); }',
  alias: 'import * as actions from "./commands"; const alias = actions; export function run(){ return alias[selected](); }',
  rest: 'import * as actions from "./commands"; const {metadata, ...remaining} = actions; export function run(){ return remaining[selected](); }',
  require: 'const actions = require("./commands"); export function run(){ return actions[selected](); }',
  dynamicImport: 'const actions = await import("./commands"); export function run(){ return actions[selected](); }',
  barrel: 'import * as actions from "./barrel"; export function run(){ return actions[selected](); }',
  callbackArgument: 'import * as actions from "./commands"; export function run(){ return register(actions[selected]); }',
  cyclicBarrel: 'import * as actions from "./cycle-a"; export function run(){ return actions[selected](); }',
})) test(`namespace computed dispatch ${name} retains possible exported capability`, (t) => {
  const root = fixture(t, {
    "src/commands.ts": 'import {spawn} from "node:child_process"; export function launch(){ return spawn("never-executed", []); } export const metadata = "data";',
    "src/barrel.ts": 'export * from "./commands";',
    "src/cycle-a.ts": 'export * from "./cycle-b"; export {launch} from "./commands";',
    "src/cycle-b.ts": 'export * from "./cycle-a";',
    "src/dispatch.ts": body,
    "src/client.ts": 'import {run} from "./dispatch"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("child_process.spawn")));
  assert.ok(!rows.some(row => row.capability === "javascript-wrapper-analysis-limit"));
});

test("namespace union control preserves known exported member dispatch", (t) => {
  const root = fixture(t, {
    "src/commands.ts": 'import {spawn} from "node:child_process"; export function launch(){ return spawn("never-executed", []); }',
    "src/dispatch.ts": 'import * as actions from "./commands"; export function run(){ return actions.launch(); }',
    "src/client.ts": 'import {run} from "./dispatch"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.includes("child_process.spawn")));
  assert.ok(rows.some(row => row.file === "src/commands.ts" && row.kind === "call" && row.capability === "child_process.spawn"));
});

test("namespace union control does not turn unexported imports into callable exports", (t) => {
  const root = fixture(t, {
    "src/commands.ts": 'import {spawn} from "node:child_process"; export const metadata = "spawn(not-a-call)";',
    "src/dispatch.ts": 'import * as actions from "./commands"; export function run(){ return register(actions[selected]); }',
    "src/client.ts": 'import {run} from "./dispatch"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(!rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.includes("child_process")));
  assert.ok(rows.some(row => row.file === "src/commands.ts" && row.kind === "capability-import"));
});

for (const [name, entry] of Object.entries({
  member: 'import {actions} from "./barrel"; export function run(){ return actions.launch(); }',
  computed: 'import {actions} from "./barrel"; export function run(){ return actions[selected](); }',
  callback: 'import {actions} from "./barrel"; export function run(){ return register(actions.launch); }',
  starBarrel: 'import {actions} from "./star"; export function run(){ return actions.launch(); }',
  nested: 'import {outer} from "./nested"; export function run(){ return outer.actions.launch(); }',
  cycle: 'import {actions} from "./cycle-a"; export function run(){ return actions.launch(); }',
})) test(`namespace re-export ${name} retains exported capability`, (t) => {
  const root = fixture(t, {
    "src/commands.ts": 'import {spawn} from "node:child_process"; export function launch(){ return spawn("never-executed", []); }',
    "src/barrel.ts": 'export * as actions from "./commands";',
    "src/star.ts": 'export * from "./barrel";',
    "src/nested.ts": 'export * as outer from "./barrel";',
    "src/cycle-a.ts": 'export * from "./cycle-b";',
    "src/cycle-b.ts": 'export * from "./cycle-a"; export * as actions from "./commands";',
    "src/dispatch.ts": entry,
    "src/client.ts": 'import {run} from "./dispatch"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes("child_process.spawn")));
  assert.ok(!rows.some(row => row.capability === "javascript-wrapper-analysis-limit"));
});

for (const [name, declaration] of Object.entries({
  typeOnly: 'export type * as actions from "./commands";',
  dataOnly: 'export * as actions from "./data";',
})) test(`namespace re-export control ${name} does not expose a process capability`, (t) => {
  const root = fixture(t, {
    "src/commands.ts": 'import {spawn} from "node:child_process"; export function launch(){ return spawn("never-executed", []); }',
    "src/data.ts": 'export const value = "metadata";',
    "src/barrel.ts": declaration,
    "src/dispatch.ts": 'import {actions} from "./barrel"; export function run(){ return register(actions[selected]); }',
    "src/client.ts": 'import {run} from "./dispatch"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(!rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.includes("child_process")));
});

for (const [name, declaration, invocation, capability] of [
  ["named", 'export {spawn as launch} from "node:child_process";', 'import {launch} from "./barrel"; export function run(){ return launch("never-executed", []); }', "child_process.spawn"],
  ["namespace", 'export * as cp from "node:child_process";', 'import {cp} from "./barrel"; export function run(){ return cp.spawn("never-executed", []); }', "child_process"],
  ["bareSpecifier", 'export {execFile as launch} from "child_process";', 'import {launch} from "./barrel"; export function run(){ return launch("never-executed", []); }', "child_process.execFile"],
  ["socket", 'export {connect as open} from "node:net";', 'import {open} from "./barrel"; export function run(){ return open("never-connected"); }', "net.connect"],
  ["defaultAlias", 'export {spawn as default} from "node:child_process";', 'import launch from "./barrel"; export function run(){ return launch("never-executed", []); }', "child_process.spawn"],
  ["starChain", 'export {spawn as launch} from "node:child_process";', 'import {launch} from "./star"; export function run(){ return launch("never-executed", []); }', "child_process.spawn"],
]) test(`primitive re-export ${name} retains known capability`, (t) => {
  const root = fixture(t, {
    "src/barrel.ts": declaration,
    "src/star.ts": 'export * from "./barrel";',
    "src/dispatch.ts": invocation,
    "src/client.ts": 'import {run} from "./dispatch"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes(capability)));
  assert.ok(!rows.some(row => row.capability === "javascript-wrapper-analysis-limit"));
});
for (const [name, declaration] of Object.entries({
  declarationTypeOnly: 'export type {spawn as launch} from "node:child_process";',
  specifierTypeOnly: 'export {type spawn as launch} from "node:child_process";',
  unknownPackage: 'export {launch} from "uninspected-package";',
})) test(`primitive re-export control ${name} does not invent a known process capability`, (t) => {
  const root = fixture(t, {
    "src/barrel.ts": declaration,
    "src/dispatch.ts": 'import {launch} from "./barrel"; export function run(){ return launch(); }',
    "src/client.ts": 'import {run} from "./dispatch"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(!rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.includes("child_process")));
  if (name === "unknownPackage") assert.ok(rows.some(row => row.file === "src/barrel.ts" && row.kind === "module-review"));
});

for (const [name, body, capability] of [
  ["named", 'import {spawn} from "./barrel"; export function run(){return spawn("never-executed",[]);}', "child_process"],
  ["namespace", 'import * as cp from "./barrel"; export function run(){return cp[selected]();}', "child_process"],
  ["chain", 'import {spawn} from "./chain"; export function run(){return spawn("never-executed",[]);}', "child_process"],
  ["namedReexport", 'import {launch} from "./named"; export function run(){return launch("never-executed",[]);}', "child_process"],
  ["cycle", 'import {spawn} from "./cycle-a"; export function run(){return spawn("never-executed",[]);}', "child_process"],
  ["socket", 'import {connect} from "./socket"; export function run(){return connect("never-connected");}', "net"],
]) test(`primitive star export ${name} retains possible module capability`, (t) => {
  const root = fixture(t, {
    "src/barrel.ts": 'export * from "node:child_process";',
    "src/chain.ts": 'export * from "./barrel";',
    "src/named.ts": 'export {spawn as launch} from "./barrel";',
    "src/cycle-a.ts": 'export * from "./cycle-b";',
    "src/cycle-b.ts": 'export * from "./cycle-a"; export * from "./barrel";',
    "src/socket.ts": 'export * from "node:net";',
    "src/dispatch.ts": body,
    "src/client.ts": 'import {run} from "./dispatch"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.startsWith("local-wrapper:") && row.capability.includes(capability)));
  assert.ok(!rows.some(row => row.capability === "javascript-wrapper-analysis-limit"));
});
for (const [name, declaration, consumer] of [
  ["typeOnly", 'export type * from "node:child_process";', 'import {spawn} from "./barrel"; spawn();'],
  ["defaultExcluded", 'export * from "node:child_process";', 'import launch from "./barrel"; launch();'],
  ["unknownPackage", 'export * from "uninspected-package";', 'import {launch} from "./barrel"; launch();'],
]) test(`primitive star export control ${name} does not invent a process capability`, (t) => {
  const root = fixture(t, {"src/barrel.ts": declaration, "src/client.ts": consumer});
  const rows = discoverBoundaries(root);
  assert.ok(!rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.includes("child_process")));
  if(name === "unknownPackage") assert.ok(rows.some(row => row.file === "src/barrel.ts" && row.kind === "module-review"));
});

test("primitive star export namespace re-export retains the wildcard summary", (t) => {
  const root = fixture(t, {
    "src/barrel.ts": 'export * from "node:child_process";',
    "src/namespace.ts": 'export * as actions from "./barrel";',
    "src/dispatch.ts": 'import {actions} from "./namespace"; export function run(){return register(actions[selected]);}',
    "src/client.ts": 'import {run} from "./dispatch"; run();',
  });
  const rows = discoverBoundaries(root);
  assert.ok(rows.some(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.includes("child_process")));
  assert.ok(!rows.some(row => row.capability === "javascript-wrapper-analysis-limit"));
});

test("primitive star export transitive barrel edit invalidates consumer dependency evidence", (t) => {
  const root = fixture(t, {
    "src/barrel.ts": 'export * from "node:child_process";',
    "src/chain.ts": 'export * from "./barrel";',
    "src/client.ts": 'import {spawn} from "./chain"; spawn("never-executed", []);',
  });
  const before = discoverBoundaries(root).find(row => row.file === "src/client.ts" && row.kind === "call" && row.capability.includes("child_process"));
  assert.ok(before);
  writeFileSync(path.join(root, "src/barrel.ts"), 'export * from "node:child_process"; // changed transitive source\n');
  const after = discoverBoundaries(root).find(row => row.id === before.id);
  assert.ok(after);
  assert.equal(after.sourceHash, before.sourceHash);
  assert.notEqual(after.dependencyHash, before.dependencyHash);
});

for (const [name, body] of Object.entries({
  named: 'function action(){spawn("never-executed",[]);} export function factory(){return action;}',
  inline: 'export function factory(){return ()=>spawn("never-executed",[]);}',
  object: 'export function factory(){return {run(){spawn("never-executed",[]);}};}',
  array: 'export function factory(){return [()=>spawn("never-executed",[])];}',
  conditional: 'function action(){spawn("never-executed",[]);} export function factory(){return selected ? action : ()=>0;}',
  implicitArrow: 'function action(){spawn("never-executed",[]);} export const factory=()=>action;',
  implicitContainer: 'export const factory=()=>({run:()=>spawn("never-executed",[])});',
  async: 'function action(){spawn("never-executed",[]);} export async function factory(){return await action;}',
})) test(`returned capability ${name} remains in the factory summary`, (t) => {
  const root = fixture(t, {
    "src/factory.ts": 'import {spawn} from "node:child_process"; '+body,
    "src/client.ts": 'import {factory} from "./factory"; factory();',
  });
  const rows=discoverBoundaries(root);
  assert.ok(rows.some(row=>row.file==="src/client.ts"&&row.kind==="call"&&row.capability.startsWith("local-wrapper:")&&row.capability.includes("child_process.spawn")));
  assert.ok(!rows.some(row=>row.capability==="javascript-wrapper-analysis-limit"));
});
for (const [name, body] of Object.entries({
  unreturned: 'export function factory(){function action(){spawn("never-executed",[]);} return "metadata";}',
  literal: 'export function factory(){return {run:"spawn(not-a-call)"};}',
})) test(`returned capability control ${name} does not invent delegation`, (t) => {
  const root=fixture(t,{
    "src/factory.ts":'import {spawn} from "node:child_process"; '+body,
    "src/client.ts":'import {factory} from "./factory"; factory();',
  });
  const rows=discoverBoundaries(root);
  assert.ok(!rows.some(row=>row.file==="src/client.ts"&&row.kind==="call"&&row.capability.includes("child_process")));
});
test("returned capability control preserves direct invoked wrapper",(t)=>{
  const root=fixture(t,{
    "src/factory.ts":'import {spawn} from "node:child_process"; export function factory(){return spawn("never-executed",[]);}',
    "src/client.ts":'import {factory} from "./factory"; factory();',
  });
  assert.ok(discoverBoundaries(root).some(row=>row.file==="src/client.ts"&&row.kind==="call"&&row.capability.includes("child_process.spawn")));
});

test("returned capability control keeps an unreturned nested concise arrow out of its enclosing summary",(t)=>{
  const root=fixture(t,{
    "src/factory.ts":'import {spawn} from "node:child_process"; export function factory(){const nested=()=>()=>spawn("never-executed",[]); return "metadata";}',
    "src/client.ts":'import {factory} from "./factory"; factory();',
  });
  assert.ok(!discoverBoundaries(root).some(row=>row.file==="src/client.ts"&&row.kind==="call"&&row.capability.includes("child_process")));
});

test("returned capability self-return cycle retains its possible capability without analysis fallback",(t)=>{
  const root=fixture(t,{
    "src/factory.ts":'import {spawn} from "node:child_process"; function action(){spawn("never-executed",[]);} export function factory(){return selected ? factory : action;}',
    "src/client.ts":'import {factory} from "./factory"; factory();',
  });
  const rows=discoverBoundaries(root);
  assert.ok(rows.some(row=>row.file==="src/client.ts"&&row.kind==="call"&&row.capability.includes("child_process.spawn")));
  assert.ok(!rows.some(row=>row.capability==="javascript-wrapper-analysis-limit"));
});
