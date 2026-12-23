#!/usr/bin/env node

import { execFileSync, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const ALL_CODEQL_LANGUAGES = [
  "javascript-typescript",
  "actions",
  "rust",
  "c-cpp",
  "python",
];

// Edits to CodeQL's own workflow or selector always fail closed to all five languages.
const SELF_PATH = /^(?:\.github\/workflows\/codeql\.yml$|scripts\/codeql-languages\.mjs$)/;

const LANGUAGE_PATTERNS = {
  "javascript-typescript":
    /(?:\.(?:[cm]?[jt]sx?|mjs|cjs)$)|^(?:package\.json$|pnpm-lock\.yaml$|next\.config|tsconfig|eslint\.config|playwright\.config)/,
  actions: /^\.github\/(?:workflows|actions)\//,
  rust: /^(?:src-tauri\/|Cargo\.(?:toml|lock)$|rust-toolchain)|\.rs$/,
  "c-cpp": /\.(?:[ch](?:pp|xx|\+\+)?|cc|mm?)$/,
  python: /\.py$|^(?:pyproject\.toml$|requirements[^/]*\.txt$)/,
};

/**
 * Select the CodeQL language categories that need analysis for a push to main.
 * Non-push triggers (such as the weekly schedule), missing/unresolvable base
 * diffs (`paths === null`), or edits to CodeQL's own workflow/selector fail
 * closed and return all five languages.
 */
export function selectCodeqlLanguages(paths, { eventName = "push" } = {}) {
  if (eventName !== "push") return [...ALL_CODEQL_LANGUAGES];
  if (paths === null || !Array.isArray(paths)) return [...ALL_CODEQL_LANGUAGES];
  const normalized = paths.map((value) => String(value).trim()).filter(Boolean);
  if (normalized.length === 0) return [...ALL_CODEQL_LANGUAGES];
  if (normalized.some((file) => SELF_PATH.test(file))) return [...ALL_CODEQL_LANGUAGES];

  return ALL_CODEQL_LANGUAGES.filter((language) =>
    normalized.some((file) => LANGUAGE_PATTERNS[language].test(file)),
  );
}

const SHA_RE = /^[0-9a-f]{40}$/i;

function changedPathsForPush(before, after, cwd = process.cwd()) {
  if (!SHA_RE.test(before) || /^0+$/.test(before) || !SHA_RE.test(after)) {
    return null;
  }
  const present = (sha) =>
    spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd, stdio: "ignore" }).status === 0;
  if (!present(before)) {
    const fetched = spawnSync("git", ["fetch", "--no-tags", "--quiet", "--depth=1", "origin", before], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    if (fetched.status !== 0 || !present(before)) return null;
  }
  try {
    return execFileSync("git", ["diff", "--name-only", `${before}..${after}`], {
      cwd,
      encoding: "utf8",
    }).split("\n");
  } catch {
    return null;
  }
}

function parseArgs(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key?.startsWith("--") || value == null) {
      throw new Error("usage: codeql-languages.mjs --event <name> [--before <sha>] [--after <sha>]");
    }
    values[key.slice(2)] = value;
  }
  return values;
}

function main() {
  const { event = "push", before = "", after = "" } = parseArgs(process.argv.slice(2));
  const paths = event === "push" ? changedPathsForPush(before, after) : null;
  const languages = selectCodeqlLanguages(paths, { eventName: event });
  process.stderr.write(
    `[codeql-languages] event=${event} selected=${JSON.stringify(languages)}\n`,
  );
  process.stdout.write(`languages=${JSON.stringify(languages)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
