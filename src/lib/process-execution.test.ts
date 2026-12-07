import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import {
  BoundedProcessOutput,
  safeProcessErrorMessage,
  terminateProcessTree,
} from "./process-execution.ts";

test("bounded process output strips ANSI, redacts secrets, and retains a capped tail", () => {
  const output = new BoundedProcessOutput(80);
  output.append("\u001b[31mstarting\u001b[0m github_pat_abcdefghijklmnopqrstuvwxyz123456\n");
  output.append("tail-".repeat(40));
  const text = output.text();
  assert.ok(Buffer.byteLength(text) <= 80);
  assert.match(text, /^\[earlier output truncated\]\n/);
  assert.doesNotMatch(text, /\u001b|github_pat_/);
  assert.equal(output.wasTruncated(), true);
});

test("spawn failures use stable path-free diagnostics", () => {
  assert.equal(
    safeProcessErrorMessage(Object.assign(new Error("/private/bin/coven"), { code: "ENOENT" }), "Coven CLI"),
    "Coven CLI executable was not found",
  );
  assert.equal(
    safeProcessErrorMessage(Object.assign(new Error("/private/bin/coven"), { code: "EACCES" }), "Coven CLI"),
    "Coven CLI executable is not permitted",
  );
  assert.equal(
    safeProcessErrorMessage(new Error("/private/bin/coven"), "Coven CLI"),
    "Coven CLI could not be started",
  );
});

test("structured process output can be bounded without rewriting valid JSON", () => {
  const output = new BoundedProcessOutput(200, { redact: false });
  output.append('{"token":"github_pat_abcdefghijklmnopqrstuvwxyz123456"}');
  assert.deepEqual(JSON.parse(output.text()), {
    token: "github_pat_abcdefghijklmnopqrstuvwxyz123456",
  });
});

test("bounded process output enforces its limit in UTF-8 bytes", () => {
  const output = new BoundedProcessOutput(48);
  output.append("prefix-" + "🦇".repeat(20));

  assert.ok(Buffer.byteLength(output.text()) <= 48);
  assert.match(output.text(), /^\[earlier output truncated\]\n/);
  assert.doesNotMatch(output.text(), /\uFFFD/);
});

test("bounded process output decodes and redacts across process chunks", () => {
  const output = new BoundedProcessOutput(200);
  const unicode = Buffer.from("🦇");
  output.append("Authorization: Bear");
  output.append("er github_pat_abcdefghijklmnop");
  output.append(Buffer.concat([
    Buffer.from("qrstuvwxyz123456\n"),
    unicode.subarray(0, 2),
  ]));
  output.append(Buffer.concat([
    unicode.subarray(2),
    Buffer.from("\n"),
  ]));

  assert.doesNotMatch(output.text(), /github_pat_|abcdefghijklmnop|qrstuvwxyz/);
  assert.match(output.text(), /Authorization: \[redacted\]/);
  assert.doesNotMatch(output.text(), /\uFFFD/);
});

for (const layout of ["single", "split", "streamed", "multiline"] as const) test(`bounded output preserves secret context across ${layout} truncation`, () => {
  const output = new BoundedProcessOutput(80);
  const value = layout === "multiline" ? "owned!synthetic!\n".repeat(600) : "owned!synthetic!".repeat(600);
  if (layout === "streamed") {
    output.append('password="');
    for (let offset = 0; offset < value.length; offset += 320) output.append(value.slice(offset, offset + 320));
    output.append('"\n');
  } else if (layout === "split") {
    output.append('password="' + value.slice(0, 4_000));
    output.append(value.slice(4_000) + '"\n');
  } else output.append('password="' + value + '"\n');
  output.append("normal completion\n");
  const text = output.text();
  assert.ok(Buffer.byteLength(text) <= 80);
  assert.match(text, /normal completion/, "A completed credential must not permanently hide later safe diagnostics");
  assert.doesNotMatch(text, /owned!|synthetic!/, "A byte cap must not erase the context needed to redact credential fragments");
  assert.match(text, /\[redacted\]/);
});

test("bounded raw structured output preserves its explicit redaction opt-out", () => {
  const output = new BoundedProcessOutput(80, { redact: false });
  output.append('password="' + "owned!synthetic!".repeat(600) + '"\n');
  assert.ok(Buffer.byteLength(output.text()) <= 80); assert.match(output.text(), /synthetic!/);
});

test("POSIX tree cleanup escalates when a descendant survives the root", {
  skip: process.platform === "win32",
  timeout: 10_000,
}, async (t) => {
  const fixtureEnv = Object.create(null) as NodeJS.ProcessEnv;
  fixtureEnv.HOME = "/nonexistent-cave-fixture-home";
  fixtureEnv.PATH = "/nonexistent-cave-fixture-path";
  const descendantProgram = `
    const control = new (require("node:net").Socket)({ fd: 3, readable: true, writable: true });
    process.on("SIGTERM", () => {});
    control.on("data", bytes => {
      if (bytes.includes(113)) control.end("q", () => process.exit(0));
    });
    // A fixture-local deadline also bounds failure before the harness can quit.
    setTimeout(() => process.exit(0), 5_000);
    process.stdout.write("ready");
  `;
  const child = spawn(process.execPath, ["-e", `
    const { spawn } = require("node:child_process");
    const descendant = spawn(process.execPath, ["-e", ${JSON.stringify(descendantProgram)}], {
      stdio: ["ignore", "pipe", "ignore", 3],
    });
    process.on("SIGTERM", () => process.exit(0));
    descendant.stdout.once("data", () => process.stdout.write("ready"));
    setTimeout(() => process.exit(0), 5_000);
  `], {
    detached: true,
    stdio: ["ignore", "pipe", "ignore", "pipe"],
    env: fixtureEnv,
  });
  // This inherited descriptor remains connected to the owned descendant after
  // root exit. Cleanup never signals a numeric PID or a recycled process group.
  const control = child.stdio[3] as import("node:net").Socket;
  let quitAcknowledged = false;
  let controlClosed = false;
  control.on("close", () => { controlClosed = true; });
  control.on("data", (bytes: Buffer) => { if (bytes.includes(113)) quitAcknowledged = true; });
  control.on("error", () => { /* Fixture-local deadline still bounds its lifetime. */ });
  try {
    await once(child.stdout!, "data", { signal: AbortSignal.timeout(2_000) });
    assert.equal(await terminateProcessTree(child, { graceMs: 500 }), true);
    const closeDeadline = performance.now() + 1_000;
    while (!controlClosed && performance.now() < closeDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(controlClosed, true, "Successful cleanup must close the descendant-owned control descriptor");
  } finally {
    // Only the direct ChildProcess handle is used if the root is still live.
    // The descendant gets an explicit control message, not a guessed group kill.
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    if (!controlClosed) {
      control.write("q");
      const deadline = performance.now() + 1_000;
      while (!quitAcknowledged && !controlClosed && performance.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.ok(quitAcknowledged || controlClosed, "Owned descendant must acknowledge quit or close its descriptor");
    }
    t.diagnostic(JSON.stringify({ quitAcknowledged, controlClosed, cleanup: "Owned control descriptor and direct ChildProcess handle only; no numeric fallback signals" }));
    control.destroy();
  }
});
