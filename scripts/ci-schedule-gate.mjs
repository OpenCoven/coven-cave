#!/usr/bin/env node

import { execFileSync, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const SHA_RE = /^[0-9a-f]{40}$/i;

function buildSafeWatchRegex(input) {
  if (input == null || input === "") {
    return /./;
  }
  if (typeof input !== "string") {
    throw new Error("invalid --watch-regex: expected string");
  }
  if (input.length > 256) {
    throw new Error("invalid --watch-regex: pattern too long");
  }
  // Reject common catastrophic-backtracking forms (nested quantifiers / repeated groups).
  if (/(?:\([^)]+[+*][^)]*\)[+*])|(?:\([^)]*\|[^)]*\)[+*])/.test(input)) {
    throw new Error("invalid --watch-regex: potentially unsafe pattern");
  }
  try {
    return new RegExp(input);
  } catch {
    throw new Error("invalid --watch-regex: failed to compile");
  }
}

// Explicit allowlist of paths provably outside the iOS chat transcript
// scroll/reflow/accessibility regression surface. Any unknown, new, or shared
// iOS file fails closed and runs the full macOS transcript suite.
const TRANSCRIPT_UNIT_TEST_RE =
  /^apps\/ios\/CovenCave\/CovenCaveTests\/(?:ChatScrollStateTests|ChatViewportRecoveryTests|MarkdownReflowTests|MarkdownPaintedReflowTests|MessageBubbleAppearanceTests)\.swift$/;
const TRANSCRIPT_UI_TEST_RE =
  /^apps\/ios\/CovenCave\/CovenCaveUITests\/(?:ChatScrollingUITests|ChatScrollBounceUITests|TranscriptAccessibilityUITests|PerformanceBaselineUITests)\.swift$/;

const NON_TRANSCRIPT_IOS_PREFIXES = [
  "apps/ios/CovenCave/CovenCaveWidgets/",
  "apps/ios/CovenCave/CovenCave/Intents/",
  "apps/ios/CovenCave/CovenCave/LiveActivity/",
  "apps/ios/CovenCave/CovenCave/Notifications/",
  "apps/ios/CovenCave/CovenCave/Security/",
  "apps/ios/CovenCave/CovenCave/Voice/",
  "apps/ios/CovenCave/CovenCave/Views/Voice/",
];

const NON_TRANSCRIPT_IOS_FILES = new Set([
  "apps/ios/CovenCave/CovenCave/State/AppModel+Tasks.swift",
  "apps/ios/CovenCave/CovenCave/State/AppModel+Reminders.swift",
  "apps/ios/CovenCave/CovenCave/State/AppModel+ProjectContext.swift",
  "apps/ios/CovenCave/CovenCave/State/DevicePairingModel.swift",
  "apps/ios/CovenCave/CovenCave/State/FamiliarDashboardSnapshot.swift",
  "apps/ios/CovenCave/CovenCave/State/FamiliarDashboardStore.swift",
  "apps/ios/CovenCave/CovenCave/State/OperatorProfile.swift",
  "apps/ios/CovenCave/CovenCave/State/ConnectionBackgroundRefresh.swift",
  "apps/ios/CovenCave/CovenCave/State/ConnectionDiagnosis.swift",
  "apps/ios/CovenCave/CovenCave/State/ConnectionRefreshCoordinator.swift",
  "apps/ios/CovenCave/CovenCave/Views/TasksView.swift",
  "apps/ios/CovenCave/CovenCave/Views/TaskDetailView.swift",
  "apps/ios/CovenCave/CovenCave/Views/SettingsView.swift",
  "apps/ios/CovenCave/CovenCave/Views/ConnectionView.swift",
  "apps/ios/CovenCave/CovenCave/Views/ConnectorsSettingsView.swift",
  "apps/ios/CovenCave/CovenCave/Views/PermissionsView.swift",
  "apps/ios/CovenCave/CovenCave/Views/PluginsPanel.swift",
  "apps/ios/CovenCave/CovenCave/Views/ProjectsPanel.swift",
  "apps/ios/CovenCave/CovenCave/Views/ProjectSwitcherView.swift",
  "apps/ios/CovenCave/CovenCave/Views/QRScannerSheet.swift",
  "apps/ios/CovenCave/CovenCave/Views/ScheduledChatSheet.swift",
  "apps/ios/CovenCave/CovenCave/Views/FamiliarHubView.swift",
  "apps/ios/CovenCave/CovenCave/Views/FamiliarHubSectionStates.swift",
  "apps/ios/CovenCave/CovenCave/Views/FamiliarsListView.swift",
  "apps/ios/CovenCave/CovenCave/Views/FamiliarAnalyticsDigestView.swift",
  "apps/ios/CovenCave/CovenCave/Views/FamiliarThreadsView.swift",
  "apps/ios/CovenCave/CovenCave/Views/LockScreenView.swift",
  "apps/ios/CovenCave/CovenCave/Views/CameraPicker.swift",
  "apps/ios/CovenCave/CovenCave/Views/ShareSheet.swift",
]);

const TRANSCRIPT_NON_IOS_TRIGGERS = [
  "packages/ios-markdown/",
  "scripts/build-ios-markdown.mjs",
  "scripts/ios-native-command.py",
  "scripts/ios-native-command.test.mjs",
  ".github/workflows/ios-transcript-regression.yml",
  "scripts/ci-schedule-gate.mjs",
];

export function isNonTranscriptPath(file) {
  const f = String(file ?? "").trim();
  if (!f) return false;
  if (TRANSCRIPT_NON_IOS_TRIGGERS.some((prefix) => f === prefix || f.startsWith(prefix))) {
    return false;
  }
  if (!f.startsWith("apps/ios/")) {
    return true;
  }
  if (f.endsWith(".md")) return true;
  if (NON_TRANSCRIPT_IOS_PREFIXES.some((prefix) => f.startsWith(prefix))) return true;
  if (NON_TRANSCRIPT_IOS_FILES.has(f)) return true;
  if (f.startsWith("apps/ios/CovenCave/CovenCaveTests/") && f.endsWith(".swift")) {
    return !TRANSCRIPT_UNIT_TEST_RE.test(f);
  }
  if (f.startsWith("apps/ios/CovenCave/CovenCaveUITests/") && f.endsWith(".swift")) {
    return !TRANSCRIPT_UI_TEST_RE.test(f);
  }
  return false;
}

/**
 * Decide whether a pull request needs the 62-minute macOS iOS transcript
 * regression suite. Fails closed (`run: true`) on missing/empty diffs or any
 * file outside the explicit non-transcript allowlist.
 */
export function shouldRunIosTranscriptPr(paths) {
  if (!Array.isArray(paths)) {
    return { run: true, reason: "fail-closed: changed file list unavailable" };
  }
  const normalized = paths.map((value) => String(value).trim()).filter(Boolean);
  if (normalized.length === 0) {
    return { run: true, reason: "fail-closed: empty diff" };
  }
  const trigger = normalized.find((file) => !isNonTranscriptPath(file));
  if (trigger) {
    return { run: true, reason: `transcript-relevant path changed: ${trigger}` };
  }
  return {
    run: false,
    reason: `all ${normalized.length} changed file(s) are outside the iOS transcript surface`,
  };
}

/**
 * Decide whether a scheduled workflow run needs to execute on `main`.
 * - Runs unconditionally on the weekly drift-check day (Monday UTC = 1) so
 *   runner image / Xcode / OS drift is always detected at least weekly.
 * - Fails closed (`run: true`) when no prior successful scheduled run exists,
 *   the API fails, or the diff against the last passing SHA cannot be computed.
 * - Skips (`run: false`) when `main` HEAD is unchanged or none of the files
 *   changed since the last passing scheduled run match `watchRegex`.
 */
export function shouldRunScheduledWorkflow({
  headSha,
  lastSuccessSha,
  changedPaths,
  watchRegex,
  nowUtc = new Date(),
  driftWeekday = 1,
}) {
  if (nowUtc.getUTCDay() === driftWeekday) {
    return { run: true, reason: "weekly environment drift check (Monday UTC)" };
  }
  if (!SHA_RE.test(String(headSha ?? ""))) {
    return { run: true, reason: "fail-closed: missing or invalid HEAD SHA" };
  }
  if (!SHA_RE.test(String(lastSuccessSha ?? ""))) {
    return { run: true, reason: "fail-closed: no prior passing scheduled run found on main" };
  }
  if (headSha.toLowerCase() === lastSuccessSha.toLowerCase()) {
    return { run: false, reason: `main HEAD ${headSha.slice(0, 12)} unchanged since last passing scheduled run` };
  }
  if (!Array.isArray(changedPaths)) {
    return { run: true, reason: "fail-closed: unable to diff since last passing scheduled run" };
  }
  const normalized = changedPaths.map((value) => String(value).trim()).filter(Boolean);
  if (normalized.length === 0) {
    return { run: false, reason: "no files changed since last passing scheduled run" };
  }
  const matched = normalized.find((file) => watchRegex.test(file));
  if (matched) {
    return { run: true, reason: `watched path changed since ${lastSuccessSha.slice(0, 12)}: ${matched}` };
  }
  return {
    run: false,
    reason: `no watched paths changed across ${normalized.length} file(s) since ${lastSuccessSha.slice(0, 12)}`,
  };
}

function ensureCommit(sha, cwd = process.cwd()) {
  if (!SHA_RE.test(String(sha ?? ""))) return false;
  const present = () =>
    spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd, stdio: "ignore" }).status === 0;
  if (present()) return true;
  const fetched = spawnSync("git", ["fetch", "--no-tags", "--quiet", "origin", sha], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return fetched.status === 0 && present();
}

function gitDiffNames(range, cwd = process.cwd()) {
  try {
    return execFileSync("git", ["diff", "--name-only", range], {
      cwd,
      encoding: "utf8",
    }).split("\n");
  } catch {
    return null;
  }
}

function fetchLastSuccessfulScheduledSha(repo, workflowFile) {
  if (!repo || !workflowFile) return null;
  const res = spawnSync(
    "gh",
    [
      "api",
      `repos/${repo}/actions/workflows/${workflowFile}/runs?event=schedule&branch=main&status=success&per_page=1`,
      "--jq",
      ".workflow_runs[0].head_sha // empty",
    ],
    { encoding: "utf8" },
  );
  if (res.status !== 0) return null;
  const sha = res.stdout.trim();
  return SHA_RE.test(sha) ? sha : null;
}

function parseArgs(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key?.startsWith("--") || value == null) {
      throw new Error(
        "usage: ci-schedule-gate.mjs --event <name> --mode <ios-transcript|schedule-only> [--workflow-file <file>] [--watch-regex <re>] [--base <sha>] [--head <sha>]",
      );
    }
    values[key.slice(2)] = value;
  }
  return values;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const event = args.event || "";
  const mode = args.mode || "schedule-only";
  let decision;

  if (event === "workflow_dispatch") {
    decision = { run: true, reason: "manual workflow_dispatch always runs" };
  } else if (event === "pull_request") {
    if (mode === "ios-transcript") {
      const base = args.base || "";
      const head = args.head || "";
      const paths =
        ensureCommit(base) && ensureCommit(head) ? gitDiffNames(`${base}...${head}`) : null;
      decision = shouldRunIosTranscriptPr(paths);
    } else {
      decision = { run: true, reason: "pull_request matched workflow path filters" };
    }
  } else if (event === "schedule") {
    const headSha = args.head || "";
    const repo = process.env.GITHUB_REPOSITORY || "";
    const workflowFile = args["workflow-file"] || "";
    const watchRegex = buildSafeWatchRegex(args["watch-regex"]);
    const nowUtc = new Date();
    if (nowUtc.getUTCDay() === 1) {
      decision = { run: true, reason: "weekly environment drift check (Monday UTC)" };
    } else {
      const lastSuccessSha = fetchLastSuccessfulScheduledSha(repo, workflowFile);
      let changedPaths = null;
      if (lastSuccessSha && SHA_RE.test(headSha)) {
        if (lastSuccessSha.toLowerCase() === headSha.toLowerCase()) {
          changedPaths = [];
        } else if (ensureCommit(lastSuccessSha) && ensureCommit(headSha)) {
          changedPaths = gitDiffNames(`${lastSuccessSha}..${headSha}`);
        }
      }
      decision = shouldRunScheduledWorkflow({
        headSha,
        lastSuccessSha,
        changedPaths,
        watchRegex,
        nowUtc,
      });
    }
  } else {
    decision = { run: true, reason: `fail-closed: unhandled event ${event || "unknown"}` };
  }

  process.stderr.write(`[ci-schedule-gate] event=${event} mode=${mode} run=${decision.run} (${decision.reason})\n`);
  process.stdout.write(`run=${decision.run}\n`);
  process.stdout.write(`reason=${decision.reason.replace(/[\r\n]+/g, " ")}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
