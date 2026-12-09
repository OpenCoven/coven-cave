#!/usr/bin/env node

import { execFileSync, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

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

function parseArgs(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key?.startsWith("--") || value == null) {
      throw new Error("usage: ci-paths.mjs --base <sha> --head <sha>");
    }
    values[key.slice(2)] = value;
  }
  return values;
}

// The run base is the base ref's live tip when the selector starts
// (capture-ci-base-snapshot.mjs), but this job's checkout holds the base only
// as it stood when the event fired. If another pull request merged while the
// run waited for a runner, that tip is not in the checkout, and the diff below
// used to die with "Invalid symmetric difference expression" on a pull request
// whose own change was fine (#6785). Fetching the commit turns "cannot resolve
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
  const { base = "", head = "" } = parseArgs(process.argv.slice(2));
  if (!head) throw new Error("head SHA is required");
  const paths = changedPaths(base, head);
  const result = paths
    ? classifyCiPaths(paths)
    : { frontend: true, rust: true, e2e: true, ios: true, docs: true };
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
