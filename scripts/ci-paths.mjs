#!/usr/bin/env node

import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { SUITES } from "./run-tests.mjs";

// The pinned Coven release is the Automations release canary's input: bumping
// it must run that frontend validation lane (#5217).
const FRONTEND_PATH =
  /^(?:src\/|public\/|schemas\/research\/|server\.(?:mjs|ts)$|scripts\/|tests\/|fixtures\/coven-automations-release\/|package\.json$|pnpm-lock\.yaml$|next\.config|playwright\.config|tsconfig|eslint\.config|postcss\.config|\.github\/(?:workflows\/|actions\/))/;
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
  /^(?:apps\/ios\/|fixtures\/coven-automations-release\/package(?:-lock)?\.json$|scripts\/(?:ios-xcodegen\.sh|build-ios-(?:markdown|terminal)\.mjs|ios-(?:select-simulator|xctest-summary)(?:\.test)?\.mjs|ios-build-ci\.test\.mjs|runtime-activity-native-transport\.mjs|native-harness-(?:teardown(?:\.test)?\.mjs|command(?:\.test)?\.mjs|command\.py)|client-v1-conformance\.mjs|coven-automations-release-canary\.ts|ci-paths\.mjs)$|package\.json$|pnpm-lock\.yaml$|\.github\/workflows\/ci\.yml$)/;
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
// and the selector itself. `scripts/run-tests.mjs` only drives `conformance`
// (windows and canary execute their own entry points directly), so adding a
// new app/api test to `scripts/run-tests.mjs` does not fire Windows or canary.
const SHARED_LANE_PATH =
  /^(?:package\.json$|pnpm-lock\.yaml$|\.github\/workflows\/ci\.yml$|\.github\/actions\/setup-cave-node\/|scripts\/ci-paths\.mjs$)/;
const LANE_PATH = {
  conformance: /^(?:schemas\/research\/|scripts\/run-tests\.mjs$)/,
  windows: /^\.github\/actions\/validate-windows-native\//,
  canary: /^(?:fixtures\/coven-automations-release\/|scripts\/test-alias-register\.mjs$)/,
};

// Build/bundle script entry points invoked during `pnpm build` (prebuild,
// build, postbuild, postinstall, and CI build retry). Any file reachable from
// these scripts forces `frontend_bundle` on.
export const BUNDLE_SCRIPT_ENTRIES = [
  "scripts/build-folder-confirmation.mjs",
  "scripts/generate-icon-subset.mjs",
  "scripts/generate-marketplace-logos.mjs",
  "scripts/generate-pwa-icons.mjs",
  "scripts/build-sandbox-runtime.mjs",
  "scripts/copy-pdf-worker.mjs",
  "scripts/next-build.mjs",
  "scripts/build-server.mjs",
  "scripts/build-with-retry.mjs",
  "scripts/bundle-budget.mjs",
  "scripts/standalone-budget.mjs",
  "scripts/fix-node-pty-spawn-helper.mjs",
];

const API_SHARED_PATH =
  /^(?:src\/app\/api\/|src\/lib\/server\/|server\.(?:ts|mjs)$|package\.json$|pnpm-lock\.yaml$|next\.config|tsconfig|\.github\/workflows\/ci\.yml$|\.github\/actions\/setup-cave-node\/|scripts\/(?:ci-paths|run-tests)\.mjs$)/;
const MOBILE_SHARED_PATH =
  /^(?:apps\/ios\/|packages\/ios-markdown\/|scripts\/(?:ios-|build-ios-|run-tests\.mjs$|ci-paths\.mjs$)|package\.json$|pnpm-lock\.yaml$|tsconfig|\.github\/workflows\/ci\.yml$|\.github\/actions\/setup-cave-node\/)/;
const BUNDLE_REQUIRED_PATH =
  /^(?:scripts\/sidecar-runtime-budget\.json$|scripts\/ci-paths\.mjs$|\.github\/workflows\/ci\.yml$|\.github\/actions\/setup-cave-node\/)/;
// Explicit allowlist of paths that cannot affect `pnpm build` outputs. Any
// path outside this allowlist fails closed and requires `frontend_bundle`.
const BUNDLE_SKIPPABLE_PATH =
  /^(?:docs\/|AGENTS\.md$|CLAUDE\.md$|README\.md$|\.agents\/|apps\/ios\/|src-tauri\/|tests\/|\.github\/workflows\/(?!ci\.yml$).+\.yml$|scripts\/.+\.(?:[cm]?[jt]s|py|sh|json)$)|(?:\.(?:test|spec)\.[cm]?[jt]sx?$)/;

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

function treeIo(root) {
  const fileCache = new Map();
  const existsCache = new Map();
  return {
    read: (file) => {
      if (!fileCache.has(file)) fileCache.set(file, readFileSync(path.join(root, file), "utf8"));
      return fileCache.get(file);
    },
    exists: (file) => {
      if (!existsCache.has(file)) {
        try {
          existsCache.set(file, statSync(path.join(root, file)).isFile());
        } catch {
          existsCache.set(file, false);
        }
      }
      return existsCache.get(file);
    },
  };
}

export function laneClosures(root = REPOSITORY_ROOT) {
  const io = treeIo(root);
  return Object.fromEntries(
    Object.entries(LANE_ENTRIES).map(([lane, entries]) => [lane, importClosure(entries, io)]),
  );
}

export function frontendSubClosures(root = REPOSITORY_ROOT) {
  const io = treeIo(root);
  return {
    api: importClosure(SUITES.api, io),
    mobile: importClosure(SUITES.mobile, io),
    bundleScripts: importClosure(BUNDLE_SCRIPT_ENTRIES, io),
  };
}

/**
 * Granular frontend sub-lanes (`api_tests`, `mobile_tests`, `frontend_bundle`)
 * backed by static import closures and fail-closed shared-config allowlists.
 * `full` (`ci:full` or missing base) enables every sub-lane unconditionally.
 */
export function selectFrontendSubLanes(
  paths,
  { frontend, full = false, subClosures = frontendSubClosures() } = {},
) {
  if (full) return { api_tests: true, mobile_tests: true, frontend_bundle: true };
  if (!frontend) return { api_tests: false, mobile_tests: false, frontend_bundle: false };
  const normalized = paths.map((value) => value.trim()).filter(Boolean);
  if (normalized.length === 0) return { api_tests: true, mobile_tests: true, frontend_bundle: true };
  const clientV1 = normalized.some((file) => CLIENT_V1_PATH.test(file));
  return {
    api_tests: clientV1 || normalized.some((file) => subClosures.api.has(file) || API_SHARED_PATH.test(file)),
    mobile_tests: normalized.some((file) => subClosures.mobile.has(file) || MOBILE_SHARED_PATH.test(file)),
    frontend_bundle: normalized.some(
      (file) => subClosures.bundleScripts.has(file) || BUNDLE_REQUIRED_PATH.test(file) || !BUNDLE_SKIPPABLE_PATH.test(file),
    ),
  };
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

// A pull request runs only the Playwright specs it changes, in one job; a
// pull request that changes none runs no browser job (#6822). The full matrix
// runs at release candidate, at release, nightly and with the `ci:full` label.
// A spec is selected when it changed or when it imports, through other files
// under tests/, a file that changed. A source change alone selects nothing:
// most specs reach most of src/, so following it would select the whole suite.
export const E2E_SPEC_LIMIT = 20;
// The agentic job alone runs the flag-on half of these specs.
export const AGENTIC_SPECS = ["tests/agentic-enhance.spec.ts", "tests/research-desk-tabs.spec.ts"];
// A file list cannot prove a change to what every browser run shares, so
// these fall back to the pull-request suite: the Playwright configuration and
// what it imports, the setup project, the evidence runner, the production
// server start, the image scripts, dependencies and the shared Node setup.
const E2E_HARNESS_ENTRIES = [
  "playwright.config.ts",
  "tests/warmup.setup.ts",
  "scripts/playwright-ci-evidence.mjs",
  "scripts/start-playwright-production.mjs",
];
const E2E_HARNESS_PATH =
  /^(?:playwright\.config|package\.json$|pnpm-lock\.yaml$|\.github\/actions\/setup-cave-node\/|scripts\/(?:install-playwright-ci|playwright-ci-image)(?:\.sh|\.test\.mjs)$)/;
// Suites with their own configuration, which the default one never loads.
const E2E_FOREIGN_PATH = /^tests\/(?:qualification|threads-live-daemon)\//;
const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/;
// File names reach a runner's argument list, so only plain ones are passed on.
const SAFE_SPEC_PATH = /^tests\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.spec\.ts$/;

function listSpecs(root, directory = "tests") {
  const found = [];
  for (const entry of readdirSync(path.join(root, directory), { withFileTypes: true })) {
    const file = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && !E2E_FOREIGN_PATH.test(`${file}/`)) found.push(...listSpecs(root, file));
    } else if (file.endsWith(".spec.ts")) found.push(file);
  }
  return found.sort();
}

/** Each spec's imports under tests/, and the files every browser run shares. */
export function e2eGraph(root = REPOSITORY_ROOT) {
  const io = treeIo(root);
  const underTests = { read: io.read, exists: (file) => file.startsWith("tests/") && io.exists(file) };
  return {
    specs: new Map(listSpecs(root).map((spec) => [spec, importClosure([spec], underTests)])),
    harness: importClosure(E2E_HARNESS_ENTRIES, io),
  };
}

/**
 * The browser run a pull request needs: `none`, `specs` (one job runs
 * exactly these files) or `suite` (the pull-request suite).
 */
export function selectChangedSpecs(paths, graph = e2eGraph(), limit = E2E_SPEC_LIMIT) {
  const changed = paths.map((value) => value.trim()).filter(Boolean);
  const changedTests = changed.filter((file) => file.startsWith("tests/"));
  const specs = [...graph.specs]
    .filter(([, closure]) => changedTests.some((file) => closure.has(file)))
    .map(([spec]) => spec)
    .sort();
  const suite = (reason) => ({ mode: "suite", specs, reason });
  const harness = changed.find((file) => graph.harness.has(file) || E2E_HARNESS_PATH.test(file));
  if (harness) return suite(`harness change: ${harness}`);
  // A spec can name an asset by string, which the import graph cannot see.
  const asset = changedTests.find((file) => !CODE_FILE.test(file) && !E2E_FOREIGN_PATH.test(file));
  if (asset) return suite(`asset change: ${asset}`);
  if (specs.some((spec) => !SAFE_SPEC_PATH.test(spec))) return suite("a selected spec has an unexpected file name");
  if (specs.length > limit) return suite(`${specs.length} specs selected, more than one runner carries (${limit})`);
  if (specs.length === 0) return { mode: "none", specs, reason: "no spec changed" };
  return { mode: "specs", specs, reason: `${specs.length} changed spec${specs.length === 1 ? "" : "s"}` };
}

// The matrix entries of ci.yml's Frontend validation job, keyed by lane.
export const VALIDATION_MATRIX = [
  { lane: "conformance", name: "protocol conformance", command: "test:conformance" },
  { lane: "canary", name: "Automations release canary", command: "canary:automations-release" },
];

/**
 * Every output Select validation publishes. `paths` is null when there is no
 * usable base; that and `full` (the `ci:full` label) select everything.
 * `changedSpecs` is set for a pull request, which runs only the specs it
 * changes; without it the browser suite is selected by path, as on a push.
 */
export function selectionOutputs(paths, { full = false, closures, subClosures, changedSpecs = false, e2e, log } = {}) {
  const everything = full || paths === null;
  const classes = everything
    ? { frontend: true, rust: true, e2e: true, ios: true, docs: true }
    : classifyCiPaths(paths);
  const frontendSubLanes = selectFrontendSubLanes(paths ?? [], {
    frontend: classes.frontend,
    full: everything,
    ...(subClosures ? { subClosures } : {}),
  });
  const lanes = selectValidationLanes(paths ?? [], { closures, full: everything });
  const validationLanes = VALIDATION_MATRIX
    .filter((entry) => lanes[entry.lane])
    .map(({ name, command }) => ({ name, command }));
  let mode = everything ? "full" : classes.e2e ? "suite" : "none";
  let specs = [];
  let phones = everything;
  if (changedSpecs && !everything) {
    const selection = selectChangedSpecs(paths, e2e ?? e2eGraph());
    mode = selection.mode;
    classes.e2e = mode !== "none";
    if (mode === "specs") specs = selection.specs;
    // The file list bounds the run, and tests/mobile has no desktop owner, so
    // the phone projects stay whole whenever a spec was selected. The suite
    // narrows them, which would otherwise drop a changed phone spec.
    phones = selection.specs.length > 0;
    lanes.agentic = selection.specs.some((spec) => AGENTIC_SPECS.includes(spec));
    log?.(`browser tests: ${mode} (${selection.reason})`);
  }
  // One job carries the changed specs. Without the full Pixel 5 and iPhone 13
  // projects, four shards carry the pull-request E2E suite (#6804).
  const shardTotal = mode === "full" ? 6 : mode === "specs" ? 1 : 4;
  return {
    ...classes,
    ...frontendSubLanes,
    ...lanes,
    full: everything,
    phones,
    validation_lanes: JSON.stringify(validationLanes),
    e2e_shards: JSON.stringify(Array.from({ length: shardTotal }, (_, index) => index + 1)),
    e2e_shard_total: shardTotal,
    e2e_mode: mode,
    e2e_specs: JSON.stringify(specs),
  };
}

function parseArgs(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || value == null) {
      throw new Error("usage: ci-paths.mjs --base <sha> --head <sha> [--full true|false] [--changed-specs true|false]");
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
  const { base = "", head = "", full = "false", "changed-specs": changedSpecs = "false" } = parseArgs(process.argv.slice(2));
  if (!head) throw new Error("head SHA is required");
  if (full !== "true" && full !== "false") throw new Error("--full must be true or false");
  if (changedSpecs !== "true" && changedSpecs !== "false") throw new Error("--changed-specs must be true or false");
  // Standard output is the job's output file, so the reason goes to the log.
  const result = selectionOutputs(changedPaths(base, head), {
    full: full === "true",
    changedSpecs: changedSpecs === "true",
    log: (message) => process.stderr.write(`[ci-paths] ${message}\n`),
  });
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
