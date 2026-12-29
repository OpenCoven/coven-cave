import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import {
  BoundedProcessOutput,
  safeProcessErrorMessage,
  terminateProcessTree,
} from "./process-execution.ts";
import { stripAnsi } from "./ansi.ts";
import { redactSecretText } from "./secret-redaction.ts";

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

// Discarding old output must never discard the label that marks the rest of a
// value as secret (#6303). Each case streams far more than the output budget.
const LONG_SECRET = "Zq7-".repeat(5_000);

function retainedBytes(output: BoundedProcessOutput): number {
  return Buffer.byteLength(Reflect.get(output, "rawValue") as string);
}

function streamed(value: string, maxBytes = 200, chunkSize = 997): string {
  const output = new BoundedProcessOutput(maxBytes);
  for (let index = 0; index < value.length; index += chunkSize) {
    output.append(value.slice(index, index + chunkSize));
  }
  const text = output.text();
  assert.ok(Buffer.byteLength(text) <= maxBytes, "output stays within its byte limit");
  return text;
}

for (const [name, before, after] of [
  ["an unquoted value", "PASSWORD=", "\n"],
  ["a quoted value that spans lines", 'PASSWORD="first line\n', '\nlast line"\n'],
  ["a quoted value with escaped quotes", 'PASSWORD="a\\"b', '\\"c"\n'],
  ["a JSON field", '{"name":"x","password":"', '"}\n'],
  ["a nested value", 'SECRET={"a":[1,{"b":"', '"}]}\n'],
  ["a command substitution", 'TOKEN=$(printf "(%s" "', '")\n'],
  ["a backtick value", "TOKEN=`echo ", "`\n"],
  ["an authorization header", "Authorization: Custom ", "\n"],
  ["an indented header continuation", "Authorization: Custom a\n  ", "\n"],
  ["an authorization assignment", 'Authorization=Digest username="', '", response="abc"\n'],
  ["a bearer token", "Bearer ", "\n"],
  ["a URL password", "https://user:", "@example.com/\n"],
  ["a URL parameter", "https://example.com/?token=", "&page=2\n"],
  ["a value after a very wide gap", `PASSWORD${" ".repeat(9_000)}=`, "\n"],
] as const) {
  test(`bounded process output hides ${name} longer than its budget`, () => {
    const finished = streamed(`starting\n${before}${LONG_SECRET}${after}visible result\n`);
    assert.doesNotMatch(finished, /Zq7/);
    assert.match(finished, /visible result\n$/, "ordinary output after the value is kept");

    const unfinished = streamed(`starting\n${before}${LONG_SECRET}`);
    assert.doesNotMatch(unfinished, /Zq7/, "a value that never ends stays hidden");
  });
}

test("bounded process output hides a long secret wherever the budget cuts it", () => {
  for (let padding = 0; padding < 900; padding += 7) {
    const text = streamed(
      `${"line of log\n".repeat(700)}${"x".repeat(padding)}\nDB_PASSWORD="${"Zq7-".repeat(60)}\n${"Zq7-".repeat(60)}" next=ok\n${"more log\n".repeat(480)}`,
      300,
      1_013,
    );
    assert.doesNotMatch(text, /Zq7/);
  }
});

test("bounded process output keeps the tail of long ordinary output", () => {
  const lines = Array.from({ length: 5_000 }, (_, index) => `line ${index}`).join("\n");
  assert.equal(
    streamed(lines, 100),
    `[earlier output truncated]\n${lines.slice(-(100 - 27))}`,
  );
  const json = `{"items":[${Array.from({ length: 5_000 }, (_, index) => `{"id":${index}}`).join(",")}]}`;
  assert.match(streamed(json, 100), /\{"id":4999\}\]\}$/, "compact JSON is not hidden");
});

test("bounded process output does not mistake terminal colours for the end of a secret", () => {
  const text = streamed(`\u001b[31mPASSWORD=\u001b[0m${"Zq7-\u001b[32m".repeat(4_000)}\nvisible result\n`);
  assert.doesNotMatch(text, /Zq7|\u001b/);
  assert.match(text, /visible result\n$/);
});

test("bounded process output hides the same text as redacting everything at once", () => {
  for (const [value, maxBytes, chunkSize] of [
    [`token:${LONG_SECRET}\`\` ${LONG_SECRET}`, 300, 997],
    [`token:${LONG_SECRET}""" ${LONG_SECRET}`, 3_000, 65_536],
    [`Authorization=Digest sk-${"Zq7-".repeat(1_505)} Auth:${LONG_SECRET}\n Zq7-`, 3_000, 65_536],
    [`sk-${LONG_SECRET}Bearer ${"Zq7-".repeat(6)}done`, 300, 20_010],
    [`Authorization: x\n  ${LONG_SECRET}\n\u001b[31m a="${"Zq7-".repeat(1_000)}", b="Zq7-"\nEND\n`, 60, 8_192],
    [`PASSWORD:${" ".repeat(9_000)}"first line\n${"Zq7 ".repeat(20)}"\n`, 200, 997],
    [`Bearer ${"Zq7-".repeat(6)}PASSWORD=${LONG_SECRET}\n`, 300, 997],
    [`Authorization=Digest u="x" 'secret'=${" ".repeat(9_000)}"${"Zq7- ".repeat(1_000)}\n${"Zq7- ".repeat(9)}"\n`, 300, 997],
  ] as const) {
    assert.doesNotMatch(redactSecretText(stripAnsi(value)), /Zq7/);
    assert.doesNotMatch(streamed(value, maxBytes, chunkSize), /Zq7/);
  }
});

test("bounded process output never shows the end of an unrecognised long token", () => {
  assert.doesNotMatch(streamed(`sk-${LONG_SECRET}${" ".repeat(1_500)}`, 6_000), /Zq7/);
});

test("bounded process output keeps a secret label at the end of a long token", () => {
  const url = `https://user:${LONG_SECRET}@example.com/`;
  const secret = "Zq7-".repeat(20);
  for (const labelled of [
    `Authorization: ${secret}\n  ${secret}\n`,
    `PASSWORD="${secret}\n${secret}"\n`,
    `api_key=${" ".repeat(6_000)}${secret}\n`,
    `Bearer ${secret}\n`,
  ]) {
    for (const chunkSize of [1, 997, 100_000]) {
      const text = streamed(`${url}${labelled}visible result\n`, 6_000, chunkSize);
      assert.doesNotMatch(text, /Zq7/, labelled.slice(0, 12));
      assert.match(text, /visible result\n$/);
    }
  }
});

test("bounded process output trims a very long token without rescanning it", () => {
  const started = performance.now();
  streamed(`${"a-".repeat(100_000)} done\n`, 64 * 1024, 300_000);
  assert.ok(performance.now() - started < 5_000);
});

test("bounded process output retains a bounded amount of malformed nesting", () => {
  for (const before of ["SECRET={]", `SECRET=${"{".repeat(80)}`, `SECRET=$(${"(".repeat(80)}`]) {
    const output = new BoundedProcessOutput(1_000);
    output.append(before);
    for (let index = 0; index < 500; index += 1) output.append("Zq7-".repeat(250));
    assert.ok(retainedBytes(output) < 16 * 1024);
    assert.doesNotMatch(output.text(), /Zq7/);
  }
});

test("bounded process output retains a bounded amount of input", () => {
  const output = new BoundedProcessOutput(1_000);
  for (let index = 0; index < 2_000; index += 1) output.append(`PASSWORD="${"Zq7-".repeat(250)}`);
  assert.ok(retainedBytes(output) < 64 * 1024);
});

test("POSIX tree cleanup escalates when a descendant survives the root", {
  skip: process.platform === "win32",
}, async () => {
  const child = spawn(process.execPath, ["-e", `
    const { spawn } = require("node:child_process");
    spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], {
      stdio: "ignore",
    });
    process.on("SIGTERM", () => process.exit(0));
    process.stdout.write("ready");
    setInterval(() => {}, 1000);
  `], {
    detached: true,
    stdio: ["ignore", "pipe", "ignore"],
  });
  assert.ok(child.pid);
  try {
    await Promise.race([
      once(child.stdout!, "data"),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("fixture did not become ready")), 2_000),
      ),
    ]);
    assert.equal(await terminateProcessTree(child, { graceMs: 500 }), true);
    assert.throws(
      () => process.kill(-child.pid!, 0),
      (error: NodeJS.ErrnoException) => error.code === "ESRCH",
    );
  } finally {
    try {
      process.kill(-child.pid!, "SIGKILL");
    } catch {
      // The expected path already exhausted the process group.
    }
  }
});
