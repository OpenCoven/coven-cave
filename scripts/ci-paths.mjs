#!/usr/bin/env node

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { SUITES } from "./run-tests.mjs";

// The pinned Coven release is the Automations release canary's input: bumping
// it must run that frontend validation lane (#5217).
const FRONTEND_PATH =
  /^(?:src\/|public\/|schemas\/research\/|server\.(?:mjs|ts)$|scripts\/|tests\/|fixtures\/coven-automations-release\/|package\.json$|pnpm-lock\.yaml$|next\.config|playwright\.config|tsconfig|eslint\.config|postcss\.config|\.github\/(?:workflows\/|actions\/validate-windows-native\/))/;
// Rust validation includes the doctest job and its contract test. Workflow
// changes must exercise that job too; otherwise a broken command can merge
// while only the frontend path-aware lanes run.
const RUST_PATH =
  /^(?:src-tauri\/|Cargo\.(?:toml|lock)$|rust-toolchain|scripts\/rust-doctest-ci\.test\.mjs|\.github\/(?:workflows\/(?:ci|full-validation)\.yml$|actions\/validate-windows-native\/))/;
const ROOT_RUNTIME_PATH = /^[^/]+\.(?:[cm]?[jt]s|tsx?)$/;
// `playwright-ci-image.sh` (#6191) and `install-playwright-ci.sh` (#5722) are
// E2E's own setup: editing either must run the jobs that execute it, as the
// iOS gate's scripts run the iOS build.
const E2E_PATH =
  /^(?:src\/(?:app|components|lib|styles)\/|tests\/|server\.(?:mjs|ts)$|playwright\.config|package\.json$|pnpm-lock\.yaml$|scripts\/(?:install-playwright-ci|playwright-ci-image)(?:\.sh|\.test\.mjs)$)/;
// `ios-select-simulator.mjs` and `ios-xctest-summary.mjs` are listed because
// they ARE the iOS gate: one chooses the destination the suite runs against,
// the other is the sole verdict on whether it ran (cave-ac372). Without them
// here, editing the gate's own machinery ran everything except the job that
// would have exercised it.
const IOS_PATH =
  /^(?:apps\/ios\/|fixtures\/coven-automations-release\/package(?:-lock)?\.json$|scripts\/(?:ios-xcodegen\.sh|build-ios-(?:markdown|terminal)\.mjs|ios-(?:select-simulator|xctest-summary)(?:\.test)?\.mjs|ios-build-ci\.test\.mjs|runtime-activity-native-transport\.mjs|native-harness-(?:teardown(?:\.test)?\.mjs|command(?:\.test)?\.mjs|command\.py)|client-v1-conformance\.mjs|coven-automations-release-canary\.ts|ci-paths(?:\.test)?\.mjs)$|package\.json$|pnpm-lock\.yaml$|\.github\/workflows\/ci\.yml$)/;
const CLIENT_V1_PATH =
  /^(?:src\/lib\/server\/client-v1\/|src\/app\/api\/client\/v1\/|src\/app\/api\/api-contracts\.test\.ts$|scripts\/(?:export-client-v1-(?:contract|hpke-vectors)|client-v1-(?:release-smoke|conformance|authority-takeover))(?:\.test)?\.mjs$|docs\/api\/client-v1(?:[./-]|$)|docs\/client-v1(?:[./-]|$)|docs\/workflows\/client-v1-conformance\.md$|\.gitattributes$)/;
// docs/ is deliberately absent from FRONTEND_PATH — a documentation change
// should not pay for lint, typecheck, and build. But that also meant the docs
// index ratchet, which only fires when a doc is added or renamed, never ran on
// the change it guards. This class gates cheap builtins-only contracts instead,
// including the continuity skill and the agent guides that load it.
const DOCS_PATH = /^(?:docs\/|AGENTS\.md$|CLAUDE\.md$|\.agents\/skills\/work-continuity\/)/;

export function classifyCiPaths(paths) {
  const normalized = paths
    .map((value) => value.trim())
    .filter(Boolean);
  const clientV1 = normalized.some((file) => CLIENT_V1_PATH.test(file));
  const sharedNodeSetup = normalized.some((file) => file.startsWith(".github/actions/setup-cave-node/"));
  return {
    frontend: clientV1 || sharedNodeSetup || normalized.some((file) => FRONTEND_PATH.test(file) || ROOT_RUNTIME_PATH.test(file)),
    rust: normalized.some((file) => RUST_PATH.test(file)),
    e2e: clientV1 || sharedNodeSetup || normalized.some((file) => E2E_PATH.test(file) || ROOT_RUNTIME_PATH.test(file)),
    ios: sharedNodeSetup || normalized.some((file) => IOS_PATH.test(file)),
    docs: clientV1 || normalized.some((file) => DOCS_PATH.test(file)),
  };
}

// Validation lanes that test one slice of the code run when a file in that
// slice changes, not on every frontend pull request (#6805). A lane's slice is
// the static import closure of its entry points, computed from the checked-out
// tree at selection time so it cannot drift from the code it describes.
const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const LANE_ENTRIES = {
  conformance: SUITES.conformance,
  windows: ["scripts/client-v1-conformance.test.mjs"],
  canary: ["scripts/coven-automations-release-canary.ts"],
};
// Inputs every lane shares: dependencies, the workflow, the shared Node setup
// and the selector itself.
const SHARED_LANE_PATH =
  /^(?:package\.json$|pnpm-lock\.yaml$|\.github\/workflows\/ci\.yml$|\.github\/actions\/setup-cave-node\/|scripts\/ci-paths\.mjs$|scripts\/run-tests\.mjs$)/;
const LANE_PATH = {
  conformance: /^schemas\/research\//,
  windows: /^\.github\/actions\/validate-windows-native\//,
  canary: /^(?:fixtures\/coven-automations-release\/|scripts\/test-alias-register\.mjs$)/,
};

const SPECIFIER_PATTERNS = [
  /\b(?:import|export)\s[^"'`;]*?\bfrom\s*["']([^"']+)["']/g,
  /\bimport\s*["']([^"']+)["']/g,
  /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
  /\bnew\s+URL\(\s*["'](\.{1,2}\/[^"']+)["']\s*,\s*import\.meta\.url/g,
];
const RESOLVE_SUFFIXES = ["", ".ts", ".tsx", ".mts", ".mjs", ".js", ".cjs", ".json", "/index.ts", "/index.tsx", "/index.mjs", "/index.js"];

function resolveSpecifier(from, specifier, exists) {
  let base;
  if (specifier.startsWith("@/")) base = path.posix.join("src", specifier.slice(2));
  else if (specifier.startsWith("./") || specifier.startsWith("../")) base = path.posix.join(path.posix.dirname(from), specifier);
  else return null;
  if (base.startsWith("..")) return null;
  for (const suffix of RESOLVE_SUFFIXES) if (exists(base + suffix)) return base + suffix;
  const source = base.replace(/\.(?:m?js|cjs)$/, "");
  for (const suffix of [".ts", ".tsx", ".mts"]) if (exists(source + suffix)) return source + suffix;
  return null;
}

/** Repository-relative files reachable from `entries` through local imports. */
export function importClosure(entries, { read, exists }) {
  const seen = new Set();
  const pending = [...entries];
  while (pending.length > 0) {
    const file = pending.pop();
    if (seen.has(file) || !exists(file)) continue;
    seen.add(file);
    if (!/\.(?:[cm]?[jt]sx?)$/.test(file)) continue;
    const source = read(file);
    for (const pattern of SPECIFIER_PATTERNS) {
      for (const match of source.matchAll(pattern)) {
        const resolved = resolveSpecifier(file, match[1], exists);
        if (resolved && !seen.has(resolved)) pending.push(resolved);
      }
    }
  }
  return seen;
}

export function laneClosures(root = REPOSITORY_ROOT) {
  const io = {
    read: (file) => readFileSync(path.join(root, file), "utf8"),
    exists: (file) => {
      try {
        return statSync(path.join(root, file)).isFile();
      } catch {
        return false;
      }
    },
  };
  return Object.fromEntries(
    Object.entries(LANE_ENTRIES).map(([lane, entries]) => [lane, importClosure(entries, io)]),
  );
}

/**
 * Which slice-specific lanes a change needs. `full` (the `ci:full` label)
 * selects every lane, including agentic E2E, which otherwise runs only at
 * release candidate and nightly.
 */
export function selectValidationLanes(paths, { closures = laneClosures(), full = false } = {}) {
  const normalized = paths.map((value) => value.trim()).filter(Boolean);
  if (full) return { conformance: true, windows: true, canary: true, agentic: true };
  const clientV1 = normalized.some((file) => CLIENT_V1_PATH.test(file));
  const shared = normalized.some((file) => SHARED_LANE_PATH.test(file));
  const lane = (name) =>
    shared || normalized.some((file) => closures[name].has(file) || LANE_PATH[name].test(file));
  return {
    conformance: clientV1 || lane("conformance"),
    windows: clientV1 || lane("windows"),
    canary: lane("canary"),
    agentic: false,
  };
}

// The matrix entries of ci.yml's Frontend validation job, keyed by lane.
export const VALIDATION_MATRIX = [
  { lane: "conformance", name: "protocol conformance", command: "test:conformance" },
  { lane: "canary", name: "Automations release canary", command: "canary:automations-release" },
];

/**
 * Every output Select validation publishes. `paths` is null when there is no
 * usable base; that and `full` (the `ci:full` label) select everything.
 */
export function selectionOutputs(paths, { full = false, closures } = {}) {
  const everything = full || paths === null;
  const classes = everything
    ? { frontend: true, rust: true, e2e: true, ios: true, docs: true }
    : classifyCiPaths(paths);
  const lanes = selectValidationLanes(paths ?? [], { closures, full: everything });
  const validationLanes = VALIDATION_MATRIX
    .filter((entry) => lanes[entry.lane])
    .map(({ name, command }) => ({ name, command }));
  // Without the full Pixel 5 and iPhone 13 projects, four shards carry the
  // pull-request E2E suite (#6804).
  const shardTotal = everything ? 6 : 4;
  return {
    ...classes,
    ...lanes,
    full: everything,
    phones: everything,
    validation_lanes: JSON.stringify(validationLanes),
    e2e_shards: JSON.stringify(Array.from({ length: shardTotal }, (_, index) => index + 1)),
    e2e_shard_total: shardTotal,
  };
}

function parseArgs(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || value == null) {
      throw new Error("usage: ci-paths.mjs --base <sha> --head <sha> [--full true|false]");
    }
    values[key.slice(2)] = value;
  }
  return values;
}

// The run base is the base ref's live tip, read after this job's checkout
// (capture-ci-base-snapshot.mjs). The checkout holds the base as it stood when
// its own fetch ran. If another pull request merges between that fetch and the
// read, the tip is not in the checkout, and the diff below used to die with
// "Invalid symmetric difference expression" on a pull request whose own
// change was fine (#6785). Fetching the commit turns "cannot resolve
// the base" into a real comparison. The merge-tree freshness guard is a
// separate check and still refuses a checkout that is stale in content.
export function ensureBaseCommit(base, { remote = "origin", cwd = process.cwd() } = {}) {
  if (!/^[0-9a-f]{40}$/.test(base)) return "unchecked";
  const present = () =>
    spawnSync("git", ["cat-file", "-e", `${base}^{commit}`], { cwd, stdio: "ignore" }).status === 0;
  if (present()) return "present";
  const fetched = spawnSync("git", ["fetch", "--no-tags", "--quiet", remote, base], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  if (fetched.status !== 0 || !present()) {
    const detail = (fetched.stderr || fetched.stdout || "").trim();
    throw new Error(
      `cannot fetch the run base ${base} from ${remote}; the checkout does not contain it and path selection cannot compare against it${detail ? `: ${detail}` : ""}`,
    );
  }
  return "fetched";
}

function changedPaths(base, head) {
  if (!base || /^0+$/.test(base)) return null;
  ensureBaseCommit(base);
  return execFileSync("git", ["diff", "--name-only", `${base}...${head}`], {
    encoding: "utf8",
  }).split("\n");
}

function main() {
  const { base = "", head = "", full = "false" } = parseArgs(process.argv.slice(2));
  if (!head) throw new Error("head SHA is required");
  if (full !== "true" && full !== "false") throw new Error("--full must be true or false");
  const result = selectionOutputs(changedPaths(base, head), { full: full === "true" });
  for (const [name, enabled] of Object.entries(result)) {
    process.stdout.write(`${name}=${enabled}\n`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main();
  } catch (error) {
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
