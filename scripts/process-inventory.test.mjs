// Every place that starts a program or opens a socket or pipe is listed, with
// a reason, and the risky ones name a test that runs them (#6303).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { KINDS, PLACES, TOOLS } from "./process-inventory.mjs";
import { processUses, rustProcessUses } from "./process-inventory-scan.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HELP = "Decide what could reach it, then update scripts/process-inventory.mjs. See docs/process-inventory.md.";
const read = (file) => readFileSync(path.join(root, file), "utf8");
const count = (uses, kind) => uses.filter((use) => use.kind === kind).length;
const uses = (text) => processUses("sample.ts", text).map(({ kind, name }) => `${kind}:${name}`);

test("the scan counts every way to reach a starter", () => {
  assert.deepEqual(uses(`import { spawn } from "node:child_process"; spawn("a");`), ["program:spawn"]);
  assert.deepEqual(uses(`import { spawn as run } from "child_process"; run("a"); run("b");`), ["program:spawn", "program:spawn"]);
  assert.deepEqual(uses(`import * as cp from "node:child_process"; cp.execSync("a");`), ["program:execSync"]);
  assert.deepEqual(uses(`import cp from "node:child_process"; cp.fork("a");`), ["program:fork"]);
  assert.deepEqual(uses(`import { execFile } from "node:child_process"; const run = promisify(execFile);`), ["program:execFile"]);
  assert.deepEqual(uses(`import { spawn } from "node:child_process"; function go(start = spawn) { start("a"); }`), ["program:spawn"]);
  assert.deepEqual(uses(`import { spawn } from "node:child_process"; go({ spawn });`), ["program:spawn"]);
  assert.deepEqual(uses(`const { exec } = await import("node:child_process"); exec("a");`), ["program:exec"]);
  assert.deepEqual(uses(`const cp = require("child_process"); cp.spawnSync("a");`), ["program:spawnSync"]);
  assert.deepEqual(uses(`(await import("node:child_process")).exec("a");`), ["program:exec"]);
  assert.deepEqual(uses(`process.getBuiltinModule("node:child_process").exec("a");`), ["program:exec"]);
  assert.deepEqual(uses(`export { spawn } from "node:child_process";`), ["program:spawn"]);
  assert.deepEqual(uses(`import * as pty from "node-pty"; pty.spawn("sh");`), ["program:spawn"]);
  assert.deepEqual(uses(`import { createServer } from "node:net"; createServer();`), ["socket:createServer"]);
  assert.deepEqual(uses(`import http from "node:http"; http.request("http://x");`), ["socket:request"]);
  assert.deepEqual(uses(`import { WebSocketServer } from "ws"; new WebSocketServer({ noServer: true });`), ["socket:WebSocketServer"]);
});

test("the scan counts a module that is handed on instead of used", () => {
  assert.deepEqual(uses(`function load() { return createRequire(root)("node-pty"); } load().spawn("sh");`), ["program:node-pty"]);
  assert.deepEqual(uses(`const cp = createRequire(import.meta.url)("node:child_process"); cp.spawn("a");`), ["program:spawn"]);
  assert.deepEqual(uses(`import("node:child_process").then(({ exec }) => exec("a"));`), ["program:child_process"]);
  assert.deepEqual(uses(`const [cp] = await Promise.all([import("node:child_process")]);`), ["program:child_process"]);
  assert.deepEqual(uses(`const net = require("net"); require("net").isIP("x"); createRequire(root)("typescript");`), []);
});

test("the scan ignores types, names and constants", () => {
  assert.deepEqual(uses(`import type { ChildProcess } from "node:child_process"; let child: ChildProcess;`), []);
  assert.deepEqual(uses(`import { type Server, isIP } from "node:net"; isIP("x"); let server: Server;`), []);
  assert.deepEqual(uses(`import { spawn } from "node:child_process"; type Start = typeof spawn; const plan = { spawn: 1 };`), []);
  assert.deepEqual(uses(`import { WebSocket } from "ws"; if (socket.readyState === WebSocket.OPEN) stop();`), []);
  assert.deepEqual(uses(`import { spawn } from "./my-spawn"; spawn("a"); /re/.exec("a");`), []);
});

test("the Rust scan reads past comments and test modules", () => {
  const found = rustProcessUses([
    "// Command::new in a comment",
    "fn a() { Command::new(\"open\"); say(\"Command::new\"); }",
    "#[cfg(test)]", "mod tests {", "    const S: &str = r#\"", "}", "\"#;", "    fn t() { Command::new(\"sh\"); let c = '}'; }", "}",
    "fn b() { std::net::TcpStream::connect_timeout(&at, wait); }",
    "fn c() { TcpListener::bind(at); pair.slave.spawn_command(cmd); }",
  ].join("\n"));
  assert.deepEqual(found.map(({ kind, line }) => `${line} ${kind}`).sort(), ["10 socket", "11 program", "11 socket", "2 program"]);
  const real = rustProcessUses('#[cfg(test)]\nuse helper;\nmod real { fn a() { Command::new(br#"\\"#); Command::new("b"); } }');
  assert.equal(real.length, 2, "only a module that is itself test code is left out");
});

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "*.ts", "*.tsx", "*.mts", "*.cts", "*.js", "*.mjs", "*.cjs", "*.rs"], {
  cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
}).split("\n").filter((file) => file && existsSync(path.join(root, file)))
  // Tests start what they like, and nothing in these folders runs in the app.
  .filter((file) => !/\.(test|spec)\.|^(tests|docs|artifacts|\.[^/]+)\/|(^|\/)tests\/|(^|[/_])tests\.rs$/.test(file));

test("every place that starts a program or opens a socket is in the inventory", () => {
  const listed = { ...TOOLS, ...PLACES };
  const problems = [];
  const seen = new Set();
  for (const file of files) {
    const found = file.endsWith(".rs") ? rustProcessUses(read(file)) : processUses(file, read(file));
    if (!found.length) continue;
    seen.add(file);
    const programs = count(found, "program");
    const sockets = count(found, "socket");
    const entry = listed[file];
    const [knownPrograms, knownSockets] = Array.isArray(entry) ? entry : [entry?.programs ?? 0, entry?.sockets ?? 0];
    if (entry && programs === knownPrograms && sockets === knownSockets) continue;
    problems.push(`${file}: ${programs} program and ${sockets} socket uses, ${entry ? `${knownPrograms} and ${knownSockets}` : "none"} in the inventory\n${found.map((use) => `    line ${use.line}: ${use.name}`).join("\n")}`);
  }
  for (const file of Object.keys(listed)) if (!seen.has(file)) problems.push(`${file} starts nothing any more`);
  assert.equal(problems.length, 0, `${problems.join("\n")}\n${HELP}`);
  assert.ok(seen.size > 150, "the scan still finds the places it should");
});

test("app code is explained, and only tools use the short form", () => {
  for (const [file, entry] of Object.entries(PLACES)) {
    assert.ok(entry.kind in KINDS, `${file} has a known kind`);
    assert.ok(entry.does?.length > 10, `${file} says what it does`);
  }
  for (const file of Object.keys(TOOLS)) assert.match(file, /^scripts\//, `${file} is app code and belongs in PLACES`);
});

test("each risky place names a test that runs it", () => {
  for (const [file, { kind, tests = [] }] of Object.entries(PLACES)) {
    if (KINDS[kind].needsTest) assert.ok(tests.length, `${file} takes ${kind} and needs a test that runs it. ${HELP}`);
    for (const name of tests) {
      assert.ok(existsSync(path.join(root, name)), `${file}: ${name} exists`);
      assert.match(read(name), name.endsWith(".rs") ? /#\[(?:tokio::)?test\]/ : /\bimport\b/, `${name} has tests`);
    }
  }
});
