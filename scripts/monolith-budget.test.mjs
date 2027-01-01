/**
 * Permanent structural guard for Wave 5 decomposed monoliths:
 *   1. Zero `src/**\/*.tsx` files exceed Babel's 500 KB deoptimization ceiling.
 *   2. Decomposed coordinator/entry files stay under explicit per-file line ceilings.
 *   3. Zero circular value-import cycles inside decomposed Wave 5 module groups.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Babel deoptimizes code generation once an input file exceeds 500 KB.
const BABEL_DEOPT_BYTES = 500_000;

const MONOLITH_LINE_CEILINGS = [
  { file: "src/components/chat-view.tsx", maxLines: 3_300 },
  { file: "src/app/api/chat/send/route.ts", maxLines: 950 },
  { file: "src/components/github-view.tsx", maxLines: 1_350 },
  { file: "src/components/board-inspector.tsx", maxLines: 1_050 },
  { file: "src/lib/cave-conversations.ts", maxLines: 600 },
  { file: "src/lib/server/research-resource-store.ts", maxLines: 1_050 },
  { file: "apps/ios/CovenCave/CovenCave/State/AppModel.swift", maxLines: 3_300 },
];

const RUST_SUBMODULE_DIR_CEILINGS = [
  { dir: "src-tauri/src/desktop_reachability", maxLinesPerFile: 900 },
];

const ACYCLIC_MODULE_GROUPS = [
  { name: "chat-view", dir: "src/components/chat-view" },
  { name: "chat-send", dir: "src/app/api/chat/send" },
  { name: "github-view", dir: "src/components/github-view" },
  { name: "board-inspector", dir: "src/components/board-inspector" },
];

function walkFiles(dir, predicate, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, predicate, acc);
    else if (predicate(full)) acc.push(full);
  }
  return acc;
}

function countLines(filePath) {
  const text = readFileSync(filePath, "utf8");
  return text.length === 0 ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/** Extract static non-type relative import targets from a TS/TSX source file. */
function relativeValueImports(filePath) {
  const source = readFileSync(filePath, "utf8");
  // Match `import ... from "./..."` and `export ... from "./..."` excluding `import type` / `export type`.
  const pattern = /^\s*(?:import|export)\s+(?!type\b)(?:[\s\S]*?\s+from\s+)?["'](\.[^"']+)["']/gm;
  const targets = [];
  for (const match of source.matchAll(pattern)) {
    const spec = match[1];
    const resolved = resolveTsImport(path.dirname(filePath), spec);
    if (resolved) targets.push(resolved);
  }
  return targets;
}

function resolveTsImport(fromDir, spec) {
  const base = path.resolve(fromDir, spec);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.mts`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function findCycle(nodes, edgesOf) {
  const state = new Map(); // 0/undef = unvisited, 1 = visiting, 2 = visited
  const stack = [];
  function dfs(node) {
    state.set(node, 1);
    stack.push(node);
    for (const next of edgesOf(node)) {
      if (!nodes.has(next)) continue;
      const st = state.get(next);
      if (st === 1) {
        const start = stack.indexOf(next);
        return [...stack.slice(start), next];
      }
      if (!st) {
        const cycle = dfs(next);
        if (cycle) return cycle;
      }
    }
    stack.pop();
    state.set(node, 2);
    return null;
  }
  for (const node of nodes) {
    if (!state.get(node)) {
      const cycle = dfs(node);
      if (cycle) return cycle;
    }
  }
  return null;
}

test("no src/**/*.tsx file exceeds Babel's 500 KB deoptimization ceiling", () => {
  const tsxFiles = walkFiles(path.join(root, "src"), (f) => f.endsWith(".tsx"));
  const oversized = tsxFiles
    .map((f) => ({ rel: path.relative(root, f), bytes: statSync(f).size }))
    .filter((entry) => entry.bytes >= BABEL_DEOPT_BYTES);
  assert.deepEqual(
    oversized,
    [],
    `TSX files exceeding Babel's 500 KB deopt threshold: ${JSON.stringify(oversized)}`,
  );
});

test("Wave 5 decomposed monoliths stay within their line ceilings", () => {
  for (const { file, maxLines } of MONOLITH_LINE_CEILINGS) {
    const abs = path.join(root, file);
    assert.ok(existsSync(abs), `expected tracked file to exist: ${file}`);
    const lines = countLines(abs);
    assert.ok(
      lines <= maxLines,
      `${file} grew to ${lines} lines (ceiling: ${maxLines}) — decompose into submodules instead of growing the coordinator`,
    );
  }
  for (const { dir, maxLinesPerFile } of RUST_SUBMODULE_DIR_CEILINGS) {
    const absDir = path.join(root, dir);
    const rsFiles = walkFiles(absDir, (f) => f.endsWith(".rs"));
    assert.ok(rsFiles.length > 1, `${dir} should remain decomposed into Rust submodules`);
    for (const f of rsFiles) {
      const lines = countLines(f);
      const rel = path.relative(root, f);
      assert.ok(
        lines <= maxLinesPerFile,
        `${rel} grew to ${lines} lines (ceiling: ${maxLinesPerFile})`,
      );
    }
  }
});

test("decomposed Wave 5 module directories have zero circular value imports", () => {
  for (const { name, dir } of ACYCLIC_MODULE_GROUPS) {
    const absDir = path.join(root, dir);
    const files = walkFiles(
      absDir,
      (f) => (f.endsWith(".ts") || f.endsWith(".tsx")) && !f.includes(".test."),
    );
    const nodeSet = new Set(files);
    const cycle = findCycle(nodeSet, relativeValueImports);
    assert.equal(
      cycle,
      null,
      `${name} has a circular value import: ${cycle ? cycle.map((f) => path.relative(root, f)).join(" -> ") : ""}`,
    );
  }
});
