import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { appendBoundedLine } from "./bounded-log.mjs";

test("appendBoundedLine appends normally while below maxBytes", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bounded-log-"));
  try {
    const logPath = path.join(dir, ".claude", "hook.log");
    appendBoundedLine(logPath, JSON.stringify({ n: 1 }), { maxBytes: 1024, retainBytes: 512 });
    appendBoundedLine(logPath, JSON.stringify({ n: 2 }), { maxBytes: 1024, retainBytes: 512 });
    const lines = readFileSync(logPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.deepEqual(lines, [{ n: 1 }, { n: 2 }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("appendBoundedLine trims to newest complete JSON lines once size exceeds maxBytes", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "bounded-log-"));
  try {
    const logPath = path.join(dir, ".claude", "hook.log");
    for (let i = 0; i < 40; i++) {
      appendBoundedLine(
        logPath,
        JSON.stringify({ i, payload: "x".repeat(40) }),
        { maxBytes: 600, retainBytes: 300 },
      );
    }
    const finalSize = statSync(logPath).size;
    assert.ok(finalSize <= 600, `expected <= 600 bytes, got ${finalSize}`);
    const lines = readFileSync(logPath, "utf8").trim().split("\n");
    assert.ok(lines.length >= 2, "retains multiple newest entries");
    const parsed = lines.map((l) => JSON.parse(l));
    assert.equal(parsed[parsed.length - 1].i, 39, "keeps the newest written entry");
    assert.ok(parsed[0].i > 0, "drops oldest entries");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
