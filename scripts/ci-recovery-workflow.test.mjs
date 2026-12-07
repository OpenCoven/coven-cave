import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { matchesGlob } from "node:path";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";

const source = await readFile(
  new URL("../.github/workflows/ci-recovery.yml", import.meta.url),
  "utf8",
);
const workflow = parse(source);

assert.equal(workflow.name, "Recover missing PR CI");
assert.deepEqual(workflow.on, {
  schedule: [{ cron: "*/10 * * * *" }],
  workflow_dispatch: null,
});
assert.deepEqual(workflow.permissions, {
  actions: "write",
  contents: "read",
  "pull-requests": "read",
});

const recovery = workflow.jobs.recover;
assert.equal(recovery["runs-on"], "ubuntu-latest");
assert.equal(recovery["timeout-minutes"], 5);

const checkout = recovery.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
assert.ok(checkout, "the workflow checks out the tested recovery script");
assert.match(checkout.uses, /^actions\/checkout@[0-9a-f]{40}$/);
assert.equal(checkout.with["persist-credentials"], false);

const detector = recovery.steps.find((step) => step.name === "Detect and recover missing CI");
assert.ok(detector, "the scheduled workflow runs the recovery detector");
assert.equal(detector.env.GITHUB_TOKEN, "${{ github.token }}");
assert.equal(detector.env.GITHUB_REPOSITORY, "${{ github.repository }}");
assert.match(detector.run, /node scripts\/ci-recovery\.mjs --apply/);

const ciSource = await readFile(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
const ciWorkflow = parse(ciSource);
assert.deepEqual(
  Object.keys(ciWorkflow.jobs).sort(),
  [
    "boundary-contracts",
    "build",
    "frontend-bundle",
    "frontend-e2e",
    "frontend-e2e-agentic",
    "frontend-validation",
    "ios",
    "paths",
    "pr-checks",
    "windows-conformance",
  ],
  "the required context aggregates bounded frontend validation lanes",
);
const prChecks = ciWorkflow.jobs["pr-checks"];
const frontendBuild = ciWorkflow.jobs.build;
const paths = ciWorkflow.jobs.paths;
assert.equal(prChecks.name, "PR checks");
assert.equal(frontendBuild.name, "Frontend build");
assert.deepEqual(ciWorkflow.permissions, {
  actions: "read",
  contents: "read",
  "pull-requests": "read",
});
assert.deepEqual(ciWorkflow.jobs.build.needs, [
  "paths",
  "boundary-contracts",
  "ios",
  "frontend-validation",
  "frontend-bundle",
  "frontend-e2e",
  "frontend-e2e-agentic",
  "windows-conformance",
]);
assert.equal(ciWorkflow.jobs.ios.name, "iOS build");
assert.equal(
  paths.outputs.run_base_ref,
  "${{ steps.base_snapshot.outputs.run_base_ref }}",
  "the selector exports the exact base ref frozen for this run",
);
assert.equal(
  paths.outputs.run_base_sha,
  "${{ steps.base_snapshot.outputs.run_base_sha }}",
  "the selector exports the exact base SHA frozen for this run",
);
const baseSnapshot = paths.steps.find((step) => step.name === "Capture run base snapshot");
assert.ok(baseSnapshot, "the selector captures a base snapshot before selecting validation");
assert.equal(baseSnapshot.id, "base_snapshot");
assert.equal(baseSnapshot.env.GH_TOKEN, "${{ github.token }}");
assert.equal(baseSnapshot.env.PR_NUMBER, "${{ github.event.pull_request.number || inputs.expected_pr_number }}");
assert.equal(
  Object.hasOwn(baseSnapshot.env, "EVENT_BASE_SHA"),
  false,
  "pull-request runs must not trust the stale event base SHA",
);
assert.equal(
  baseSnapshot.run,
  "node scripts/capture-ci-base-snapshot.mjs >> \"$GITHUB_OUTPUT\"",
);
const pathSelector = paths.steps.find((step) => step.name === "Select path-aware validation");
assert.ok(
  paths.steps.indexOf(baseSnapshot) < paths.steps.indexOf(pathSelector),
  "the base is frozen before path-aware work begins",
);
assert.equal(
  pathSelector.env.BASE_SHA,
  "${{ github.event_name == 'push' && github.event.before || steps.base_snapshot.outputs.run_base_sha }}",
  "PR and dispatch path selection use the live base snapshot; only push uses event.before",
);
assert.deepEqual(ciWorkflow.jobs["frontend-validation"].strategy.matrix.validation, [
  { name: "lint", command: "lint" },
  { name: "typecheck", command: "typecheck" },
  { name: "test wiring", command: "check:tests-wired" },
  { name: "protocol conformance", command: "test:conformance" },
  { name: "app tests", command: "test:app" },
  { name: "API tests", command: "test:api" },
  { name: "mobile tests", command: "test:mobile" },
  { name: "Automations release canary", command: "canary:automations-release" },
]);
assert.equal(ciWorkflow.jobs["frontend-validation"].strategy["fail-fast"], false);
assert.equal(
  ciWorkflow.jobs["frontend-validation"].steps.at(-1)?.run,
  "pnpm ${{ matrix.validation.command }}",
  "each frontend validation matrix lane runs its declared command",
);
const windowsConformance = ciWorkflow.jobs["windows-conformance"];
assert.equal(windowsConformance.name, "Frontend validation (Windows startup controls)");
assert.equal(windowsConformance["runs-on"], "windows-latest");
assert.equal(windowsConformance["timeout-minutes"], 20);
assert.deepEqual(windowsConformance.permissions, { contents: "read" });
assert.deepEqual(windowsConformance.defaults, { run: { shell: "bash" } });
assert.equal(windowsConformance.needs, "paths");
assert.equal(windowsConformance.environment, undefined);
assert.equal(windowsConformance["continue-on-error"], undefined);
assert.equal(
  windowsConformance.steps.find((step) => step.uses?.startsWith("actions/checkout@")).with["persist-credentials"],
  false,
);
assert.ok(windowsConformance.steps.some((step) => step.name === "Refuse a stale merge-tree checkout"));
assert.deepEqual(
  windowsConformance.steps.find((step) => step.uses?.startsWith("actions/setup-node@")).with,
  { "node-version": 24, cache: "pnpm" },
);
assert.deepEqual(windowsConformance.steps.filter((step) => step.run?.startsWith("pnpm ")).map((step) => step.run),
  ["pnpm install --frozen-lockfile"]);
assert.equal(
  windowsConformance.steps.at(-1).run,
  "node --experimental-strip-types --test --test-concurrency=1 scripts/client-v1-conformance.test.mjs",
  "the Windows lane directly executes the existing startup controls, not an unrelated suite or parser-only filter",
);
assert.equal(windowsConformance.steps.at(-1).if, undefined);
assert.equal(windowsConformance.steps.at(-1)["continue-on-error"], undefined);
const defaultE2e = ciWorkflow.jobs["frontend-e2e"].steps.find(
  (step) => step.name === "Validate end-to-end behavior",
);
assert.ok(defaultE2e, "CI keeps default-off end-to-end coverage");
assert.deepEqual(ciWorkflow.jobs["frontend-e2e"].strategy.matrix.shard, [1, 2, 3, 4, 5, 6, 7, 8]);
assert.equal(ciWorkflow.jobs["frontend-e2e"].strategy["fail-fast"], false);
assert.deepEqual(
  defaultE2e.env,
  { PLAYWRIGHT_SHARD: "${{ matrix.shard }}" },
  "the shard number is available to both the runner and its diagnostics",
);
assert.match(
  defaultE2e.run,
  /pnpm exec playwright test \\\n\s+--shard="\$PLAYWRIGHT_SHARD\/8" \\\n\s+--workers=1 \\\n\s+--reporter="github,line"/,
  "default end-to-end coverage is distributed across named, independently retryable runners",
);
assert.match(
  defaultE2e.run,
  /if \[ "\$PLAYWRIGHT_SHARD" = "3" \]; then[\s\S]*free -h[\s\S]*df -h \/[\s\S]*\/sys\/fs\/cgroup\/memory\.events[\s\S]*ps -eo pid,ppid,stat,etimes,rss,pcpu,pmem,comm[\s\S]*sleep 30/,
  "the repeatedly terminated shard streams bounded host telemetry before a runner can disappear",
);
assert.match(
  defaultE2e.run,
  /trap 'kill "\$telemetry_pid" 2>\/dev\/null \|\| true; wait "\$telemetry_pid" 2>\/dev\/null \|\| true' EXIT/,
  "the shard telemetry process is reaped after Playwright exits",
);
assert.equal(
  defaultE2e.env.NEXT_PUBLIC_CAVE_AGENTIC_RECOMMENDATIONS,
  undefined,
  "default end-to-end coverage does not enable agentic recommendations",
);

const agenticE2e = ciWorkflow.jobs["frontend-e2e-agentic"].steps.find(
  (step) => step.name === "Validate flag-enabled agentic journeys",
);
assert.ok(agenticE2e, "CI runs explicitly enabled Board and Research recommendation journeys");
assert.equal(agenticE2e.env, undefined);
assert.equal(
  ciWorkflow.jobs["frontend-e2e-agentic"].env.NEXT_PUBLIC_CAVE_AGENTIC_RECOMMENDATIONS,
  "1",
);
assert.equal(
  agenticE2e.run,
  "bash scripts/playwright-ci-image.sh run pnpm exec playwright test tests/agentic-enhance.spec.ts tests/research-desk-tabs.spec.ts --project=desktop --workers=1 --no-deps",
  "the enabled journeys run in a separate desktop server with only their necessary flags",
);
const bundleRun = ciWorkflow.jobs["frontend-bundle"].steps.at(-1)?.run;
assert.ok(bundleRun, "the frontend bundle job ends with a build script");
// The retry, its terminal message and the build-gate stop live in one script
// shared with full validation and the release build (#6087); its own test
// covers that a terminal failure never claims another retry.
assert.equal(bundleRun, "node scripts/build-with-retry.mjs");
assert.equal(
  ciWorkflow["run-name"],
  "CI ${{ github.event_name }} ${{ inputs.expected_sha || github.sha }}",
  "workflow_dispatch runs must expose their expected SHA to REST inventory",
);
assert.deepEqual(ciWorkflow.on.workflow_dispatch, {
  inputs: {
    expected_sha: {
      description: "Expected pull request head SHA",
      required: true,
      type: "string",
    },
    expected_pr_number: {
      description: "Pull request number used for recovery concurrency",
      required: true,
      type: "string",
    },
  },
});
assert.equal(
  ciWorkflow.concurrency.group,
  "ci-${{ github.event_name == 'push' && 'main' || format('pr-{0}', github.event.pull_request.number || inputs.expected_pr_number || github.run_id) }}",
  "main pushes must share one key while each pull request and its recovery dispatch share a PR-scoped key",
);
// Main pushes share a constant key and cancel stale predecessors. Sharing the
// PR key is also deliberate, but CANCELLING from a recovery dispatch is not: a
// dispatch resolves to the same group as the run it is rescuing, so with a
// blanket cancel-in-progress it kills that run and the required check never
// reports — observed on #4618, where one head collected three cancelled runs
// and no verdict, each cancellation feeding ci-recovery's
// `cancelled_latest_run` wedge test and provoking the next dispatch
// (cave-f22tp). Excluded from cancellation, a dispatch queues behind the
// in-flight run instead.
assert.equal(
  ciWorkflow.concurrency["cancel-in-progress"],
  "${{ github.event_name != 'workflow_dispatch' }}",
  "a main push must cancel its predecessor while a recovery dispatch never cancels the run it exists to rescue",
);
const expectedSubordinateJobGuards = {
  paths: "github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha",
  ios:
    "needs.paths.outputs.ios == 'true' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
  "frontend-validation":
    "needs.paths.outputs.frontend == 'true' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
  "frontend-bundle":
    "needs.paths.outputs.frontend == 'true' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
  "frontend-e2e":
    "needs.paths.outputs.e2e == 'true' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
  "frontend-e2e-agentic":
    "needs.paths.outputs.e2e == 'true' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
  "windows-conformance":
    "needs.paths.outputs.frontend == 'true' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
};
for (const [jobName, guard] of Object.entries(expectedSubordinateJobGuards)) {
  assert.equal(
    ciWorkflow.jobs[jobName].if,
    guard,
    `${jobName} must not run a recovery dispatch after the branch head moves`,
  );
}
for (const job of [prChecks, frontendBuild]) {
  assert.equal(
    job.if,
    job === frontendBuild ? "always()" : undefined,
    `${job.name} must always report rather than skip a mismatched recovery dispatch as success`,
  );
  const mismatchCheck = job.steps[0];
  assert.equal(
    mismatchCheck?.name,
    "Refuse recovery SHA mismatch",
    `${job.name} must start by rejecting a recovery dispatch for another commit`,
  );
  assert.deepEqual(mismatchCheck.env, {
    EXPECTED_SHA: "${{ inputs.expected_sha }}",
    ACTUAL_SHA: "${{ github.sha }}",
  });
  assert.match(
    mismatchCheck.run,
    /if \[ "\$GITHUB_EVENT_NAME" = "workflow_dispatch" \] && \[ "\$ACTUAL_SHA" != "\$EXPECTED_SHA" \]; then/,
    `${job.name} must fail only mismatched recovery dispatches`,
  );
  assert.match(
    mismatchCheck.run,
    /::error::.*expected.*actual/i,
    `${job.name} must make a recovery SHA mismatch diagnosable`,
  );
  assert.match(
    mismatchCheck.run,
    /exit 1/,
    `${job.name} must fail rather than produce a successful skipped required check`,
  );
}
const prCommands = prChecks.steps
  .map((step) => step.run)
  .filter((run) => run?.startsWith("pnpm "));
assert.deepEqual(prCommands, [
  "pnpm install --frozen-lockfile",
  "pnpm lint",
  "pnpm typecheck",
  "pnpm check:tests-wired",
  "pnpm test:app",
  "pnpm test:api",
  "pnpm test:mobile",
]);
assert.match(
  ciWorkflow.jobs["pr-checks"].steps.find((step) => step.uses?.startsWith("actions/checkout@")).with.ref,
  /refs\/pull\/.*merge/,
  "PR checks validates the pull-request merge ref",
);
assert.equal(
  ciWorkflow.jobs.ios.steps.some((step) => step.run === "bash scripts/ios-xcodegen.sh"),
  true,
  "PR iOS validation uses the canonical generator",
);
assert.equal(
  ciWorkflow.jobs.ios.steps.some((step) => step.run?.startsWith("xcodebuild ")),
  true,
  "PR iOS validation compiles the app without signing",
);
const prerequisite = ciWorkflow.jobs.build.steps.find(
  (step) => step.name === "Require selected validation",
);
assert.ok(prerequisite, "the required Frontend build aggregates prerequisite job results");
assert.equal(prerequisite.env.BOUNDARY_CONTRACTS_RESULT, "${{ needs.boundary-contracts.result }}");
assert.match(prerequisite.run, /test "\$IOS_RESULT" = "success"/);
assert.match(prerequisite.run, /test "\$FRONTEND_VALIDATION_RESULT" = "success"/);
assert.match(prerequisite.run, /test "\$FRONTEND_BUNDLE_RESULT" = "success"/);
assert.match(prerequisite.run, /test "\$FRONTEND_E2E_RESULT" = "success"/);
assert.match(prerequisite.run, /test "\$FRONTEND_E2E_AGENTIC_RESULT" = "success"/);
assert.equal(prerequisite.env.WINDOWS_CONFORMANCE_RESULT, "${{ needs.windows-conformance.result }}");
assert.match(prerequisite.run, /test "\$WINDOWS_CONFORMANCE_RESULT" = "success"/);
const aggregateEnvironment = {
  ...process.env,
  PATHS_RESULT: "success",
  BOUNDARY_CONTRACTS_RESULT: "success",
  FRONTEND_ENABLED: "true",
  FRONTEND_VALIDATION_RESULT: "success",
  FRONTEND_BUNDLE_RESULT: "success",
  WINDOWS_CONFORMANCE_RESULT: "success",
  E2E_ENABLED: "true",
  FRONTEND_E2E_RESULT: "success",
  FRONTEND_E2E_AGENTIC_RESULT: "success",
  IOS_ENABLED: "true",
  IOS_RESULT: "success",
};
for (const field of [
  "BOUNDARY_CONTRACTS_RESULT",
  "PATHS_RESULT",
  "FRONTEND_VALIDATION_RESULT",
  "FRONTEND_BUNDLE_RESULT",
  "WINDOWS_CONFORMANCE_RESULT",
  "FRONTEND_E2E_RESULT",
  "FRONTEND_E2E_AGENTIC_RESULT",
  "IOS_RESULT",
]) {
  for (const result of ["success", "failure", "cancelled", "skipped", ""]) {
    const run = spawnSync("bash", ["-c", prerequisite.run], {
      env: { ...aggregateEnvironment, [field]: result },
    });
    assert.equal(run.status === 0, result === "success", `${field}=${result} must not produce a false green aggregate`);
  }
}
for (const result of ["success", "failure", "cancelled", "skipped", "", "in_progress"]) {
  const run = spawnSync("bash", ["-c", prerequisite.run], { env: {
    ...aggregateEnvironment,
    FRONTEND_ENABLED: "false",
    FRONTEND_VALIDATION_RESULT: "skipped",
    FRONTEND_BUNDLE_RESULT: "skipped",
    WINDOWS_CONFORMANCE_RESULT: "skipped",
    E2E_ENABLED: "false",
    FRONTEND_E2E_RESULT: "skipped",
    FRONTEND_E2E_AGENTIC_RESULT: "skipped",
    IOS_ENABLED: "false",
    IOS_RESULT: "skipped",
    BOUNDARY_CONTRACTS_RESULT: result,
  } });
  assert.equal(run.status === 0, result === "success", `documentation-only changes still require current boundary proof: ${result}`);
}
assert.equal(
  ciWorkflow.jobs.build.steps.some((step) => step.run?.includes("playwright test")),
  false,
  "the protected aggregator does not repeat Playwright work on one monolithic runner",
);

const releaseSource = await readFile(
  new URL("../.github/workflows/release.yml", import.meta.url),
  "utf8",
);
const releaseWorkflow = parse(releaseSource);
for (const jobName of [
  "release-web-core",
  "release-web-validation",
  "release-e2e",
  "release-e2e-agentic",
  "release-platform-validation",
  "release-windows-native",
  "release-ios-build",
]) {
  assert.ok(releaseWorkflow.jobs[jobName], `release workflow defines ${jobName}`);
}
assert.deepEqual(
  releaseWorkflow.jobs.build.needs,
  [
    "daemon-package",
    "source-version",
    "release-web-validation",
    "release-platform-validation",
    "release-windows-native",
    "release-object",
  ],
  "artifact builds wait for release validation without depending on TestFlight publication",
);

const windowsWorkflow = parse(await readFile(new URL("../.github/workflows/windows-startup.yml", import.meta.url), "utf8"));
const windowsPaths = windowsWorkflow.on.pull_request.paths;
for (const file of [
  "src/lib/coven-bin.ts",
  "src/lib/server/copilot-capability-probe.ts",
  "src/lib/server/x-oauth.ts",
  "src/future-boundary/deep/new-process.ts",
  "scripts/process-boundary-inventory.mjs",
  "scripts/future-boundary/deep/new-probe.ps1",
  "server.ts",
  "tsconfig.json",
  "src/lib/daemon-socket-occupancy.ts",
  "src-tauri/src/future-boundary.rs",
  ".github/workflows/windows-startup.yml",
]) {
  test(`Windows boundary lane admits source-input changes: ${file}`, () => {
    assert.equal(windowsPaths.some((pattern) => matchesGlob(file, pattern)), true, `A source-only PR changing ${file} must not silently omit the Windows boundary lane`);
  });
}
for (const file of ["README.md", "docs/example.md"]) {
  test(`Windows boundary path selection preserves non-source scope: ${file}`, () => {
    assert.equal(windowsPaths.some((pattern) => matchesGlob(file, pattern)), false);
  });
}

test("Windows controlled lane includes shared executable-discovery deadline contracts", () => {
  const step = windowsWorkflow.jobs["process-boundaries"].steps.find((entry) => entry.name === "Exercise controlled probe admission and cancellation");
  assert.ok(step);
  assert.match(step.run, /src\/lib\/coven-bin\.deadline\.test\.mjs/, "Registry and shared PATH deadline cases must enter the Windows lane");
  assert.ok(step.run.includes("src/lib/coven-bin.toolchain-environment.test.mjs"), "Toolchain metadata privacy cases must enter the Windows lane");
  assert.ok(step.run.includes("src/lib/server/onboarding-prerequisite-probes.environment.test.mjs"), "WebView registry environment cases must enter the Windows lane");
  assert.ok(step.run.includes("src/lib/server/onboarding-prerequisite-probes.lookup.test.mjs"), "Onboarding lookup privacy/deadline cases must enter the Windows lane");
});

console.log("ci-recovery-workflow.test.mjs: ok");
