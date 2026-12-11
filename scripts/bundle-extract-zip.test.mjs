#!/usr/bin/env node
// The bundle scripts extract Piper's and whisper.cpp's Windows .zip archives.
// The windows-2025-vs2026 runner image dropped `unzip` from PATH in
// 20261207.335 (actions/runner-images#15504), which failed v0.5.25-rc.1.
// These tests run each script's extract_zip with no `unzip` on PATH and keep
// a bare `unzip` call from coming back.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPTS = ["scripts/sidecar-bundle.sh", "scripts/whisper-runtime-bundle.sh"];

function extractZipFunction(script) {
  const source = readFileSync(path.join(root, script), "utf8");
  const match = source.match(/^extract_zip\(\) \{\n[\s\S]*?\n\}\n/m);
  assert.ok(match, `${script} defines extract_zip`);
  return { source, fn: match[0] };
}

function runWithPath(fn, binDir, args) {
  // Only the shim folder is on PATH, so no unzip, 7z or PowerShell is found
  // unless a case puts one there. (/bin is /usr/bin on merged-usr Linux, where
  // the real unzip lives.)
  return spawnSync("/bin/bash", ["-c", `set -euo pipefail\n${fn}\nextract_zip "$@"`, "extract_zip", ...args], {
    encoding: "utf8",
    env: { PATH: binDir },
  });
}

function shim(dir, name, body) {
  const file = path.join(dir, name);
  writeFileSync(file, `#!/bin/bash\n${body}\n`);
  chmodSync(file, 0o755);
}

for (const script of SCRIPTS) {
  test(`${script} extracts zips through extract_zip only`, () => {
    const { source } = extractZipFunction(script);
    const bareCalls = source
      .split("\n")
      .filter((line) => !/^\s*#/.test(line))
      .filter((line) => /(^|[\s;(|&])unzip\s/.test(line) && !line.includes("command -v unzip"))
      .filter((line) => !/^\s*unzip -q "\$archive" -d "\$dest"$/.test(line));
    assert.deepEqual(bareCalls, [], "every .zip goes through extract_zip");
    assert.match(source, /extract_zip "\$archive" /);
  });

  test(`${script} extract_zip falls back to 7z when unzip is missing`, () => {
    const { fn } = extractZipFunction(script);
    const dir = mkdtempSync(path.join(tmpdir(), "extract-zip-"));
    try {
      const log = path.join(dir, "7z.log");
      shim(dir, "7z", `echo "$@" > ${JSON.stringify(log)}`);
      shim(dir, "mkdir", `exec /bin/mkdir "$@"`);
      const result = runWithPath(fn, dir, ["/in/runtime.zip", path.join(dir, "out")]);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(readFileSync(log, "utf8").trim(), `x -y -bd -o${path.join(dir, "out")} /in/runtime.zip`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test(`${script} extract_zip prefers unzip when it is installed`, () => {
    const { fn } = extractZipFunction(script);
    const dir = mkdtempSync(path.join(tmpdir(), "extract-zip-"));
    try {
      const log = path.join(dir, "unzip.log");
      shim(dir, "unzip", `echo "$@" > ${JSON.stringify(log)}`);
      shim(dir, "7z", "exit 99");
      shim(dir, "mkdir", `exec /bin/mkdir "$@"`);
      const result = runWithPath(fn, dir, ["/in/runtime.zip", path.join(dir, "out")]);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(readFileSync(log, "utf8").trim(), `-q /in/runtime.zip -d ${path.join(dir, "out")}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test(`${script} extract_zip names the archive when no extractor exists`, () => {
    const { fn } = extractZipFunction(script);
    const dir = mkdtempSync(path.join(tmpdir(), "extract-zip-"));
    try {
      shim(dir, "mkdir", `exec /bin/mkdir "$@"`);
      const result = runWithPath(fn, dir, ["/in/runtime.zip", path.join(dir, "out")]);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /no zip extractor \(unzip, 7z or PowerShell\) for \/in\/runtime\.zip/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
