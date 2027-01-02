import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
    "api-tests",
    "build",
    "frontend-bundle",
    "frontend-e2e",
    "frontend-e2e-agentic",
    "frontend-e2e-build",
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
const buildNodeSetup = frontendBuild.steps.find((step) => step.uses?.startsWith("actions/setup-node@"));
assert.equal(buildNodeSetup.with["node-version"], 24);
assert.equal(buildNodeSetup.with.cache, undefined, "the gate must not cache an unused pnpm store");
assert.ok(!frontendBuild.steps.some((step) => step.uses?.startsWith("pnpm/action-setup@")));
assert.deepEqual(ciWorkflow.permissions, {
  actions: "read",
  contents: "read",
  "pull-requests": "read",
});
assert.deepEqual(ciWorkflow.jobs.build.needs, [
  "paths",
  "pr-checks",
  "api-tests",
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
  "${{ steps.base_snapshot.outputs.run_base_sha }}",
  "PR and dispatch path selection use the live base snapshot",
);
// Lint, typecheck, test wiring and the app, API and mobile suites run once, in
// PR checks (#6803). The remaining lanes come from Select validation, which
// lists the ones whose imports changed (#6805).
assert.equal(
  ciWorkflow.jobs["frontend-validation"].strategy.matrix.validation,
  "${{ fromJSON(needs.paths.outputs.validation_lanes) }}",
);
assert.equal(paths.outputs.validation_lanes, "${{ steps.paths.outputs.validation_lanes }}");
for (const lane of ["conformance", "windows", "canary", "agentic", "full"]) {
  assert.equal(paths.outputs[lane], `\${{ steps.paths.outputs.${lane} }}`, `Select validation exports ${lane}`);
}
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
assert.ok(windowsConformance.steps.some((step) => step.uses === "./.github/actions/setup-cave-node"));
const sharedNodeSetup = parse(await readFile(new URL("../.github/actions/setup-cave-node/action.yml", import.meta.url), "utf8"));
assert.equal(sharedNodeSetup.runs.using, "composite");
assert.deepEqual(sharedNodeSetup.runs.steps, [
  { uses: "pnpm/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1" },
  { uses: "actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020", with: { "node-version": 24, cache: "pnpm" } },
]);
const apiSteps = ciWorkflow.jobs["api-tests"].steps;
const apiInstallIndex = apiSteps.findIndex((step) => step.run === "pnpm install --frozen-lockfile");
assert.ok(apiInstallIndex >= 2, "API tests install dependencies after setting up the toolchain");
assert.deepEqual(
  apiSteps.slice(apiInstallIndex - 2, apiInstallIndex),
  [
    { uses: "pnpm/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1" },
    { uses: "actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020", with: { "node-version": 24 } },
  ],
  "API tests use the pinned toolchain without a local action or shared cache",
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
// Pull requests leave the full Pixel 5 and iPhone 13 projects to nightly,
// release candidate and ci:full, in four shards instead of six (#6804). A
// pull request that changes specs runs only those, in one job (#6822).
assert.equal(
  ciWorkflow.jobs["frontend-e2e"].name,
  "Frontend E2E (${{ needs.paths.outputs.e2e_mode == 'specs' && 'changed specs' || format('{0}/{1}', matrix.shard, needs.paths.outputs.e2e_shard_total) }})",
);
assert.equal(ciWorkflow.jobs["frontend-e2e"].strategy.matrix.shard, "${{ fromJSON(needs.paths.outputs.e2e_shards) }}");
assert.equal(ciWorkflow.jobs["frontend-e2e"].strategy["fail-fast"], false);
for (const output of ["phones", "e2e_shards", "e2e_shard_total", "e2e_mode", "e2e_specs"]) {
  assert.equal(paths.outputs[output], `\${{ steps.paths.outputs.${output} }}`, `Select validation exports ${output}`);
}
assert.deepEqual(
  defaultE2e.env,
  {
    CAVE_E2E_SKIP_BUILD: "1",
    PLAYWRIGHT_SHARD: "${{ matrix.shard }}",
    PLAYWRIGHT_SHARD_TOTAL: "${{ needs.paths.outputs.e2e_shard_total }}",
    CAVE_E2E_PHONE_PROJECTS: "${{ needs.paths.outputs.phones }}",
    CAVE_E2E_SPEC_FILES: "${{ needs.paths.outputs.e2e_specs }}",
  },
  "the shard, the shard count, the phone-project choice and the changed specs reach the runner and its diagnostics",
);
// The spec list comes from a pull request's file names. It reaches the runner
// as an environment value and is never expanded into a shell line.
for (const [id, job] of Object.entries(ciWorkflow.jobs)) {
  for (const step of job.steps ?? []) {
    assert.doesNotMatch(step.run ?? "", /e2e_specs/, `${id} must not interpolate the changed-spec list into a script`);
  }
}
assert.match(
  pathSelector.run,
  /changed_specs=false\n\s*if \[ -n "\$PR_NUMBER" \]; then\n[\s\S]*changed_specs=true\n\s*fi\n\s*node scripts\/ci-paths\.mjs --base "\$BASE_SHA" --head "\$HEAD_SHA" --full "\$full" --changed-specs "\$changed_specs" >> "\$GITHUB_OUTPUT"/,
  "only a pull request (or a recovery run that names one) runs just its changed specs; a run without one keeps the path-based suite",
);
assert.match(
  defaultE2e.run,
  /node scripts\/playwright-ci-evidence\.mjs \\\n\s+--shard="\$PLAYWRIGHT_SHARD\/\$PLAYWRIGHT_SHARD_TOTAL" \\\n\s+--workers=1/,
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
  "node scripts/playwright-ci-evidence.mjs tests/agentic-enhance.spec.ts tests/research-desk-tabs.spec.ts --project=desktop --workers=1 --no-deps",
  "the enabled journeys run in a separate desktop server with only their necessary flags",
);
for (const jobName of ["frontend-e2e", "frontend-e2e-agentic"]) {
  const job = ciWorkflow.jobs[jobName];
  const evidence = job.steps.find(step => step.name === "Preserve Playwright execution evidence");
  assert.equal(evidence?.if, "always()", `${jobName} preserves zero-test and failed evidence too`);
  assert.equal(evidence?.with?.path, "playwright-evidence/");
  assert.equal(evidence?.with?.["retention-days"], 7);
  assert.match(evidence?.with?.name, /github\.run_id/);
  assert.match(evidence?.with?.name, /github\.run_attempt/);
  const execution = job.steps.find(step => step.run?.includes("node scripts/playwright-ci-evidence.mjs"));
  assert.equal(execution["continue-on-error"], undefined, "execution evidence cannot be advisory");
}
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
// ci.yml no longer runs on push to main; nightly validation judges main (#6806).
assert.equal(ciWorkflow.on.push, undefined);
assert.equal(
  ciWorkflow.concurrency.group,
  "ci-pr-${{ github.event.pull_request.number || inputs.expected_pr_number || github.run_id }}",
  "each pull request and its recovery dispatch share a PR-scoped key",
);
// Sharing the PR key is deliberate, but CANCELLING from a recovery dispatch is not: a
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
  "a new push cancels its pull request's stale run while a recovery dispatch never cancels the run it exists to rescue",
);
const expectedSubordinateJobGuards = {
  paths: "github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha",
  "api-tests": "needs.paths.outputs.api_tests == 'true' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
  "pr-checks":
    "needs.paths.outputs.frontend == 'true' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
  ios:
    "needs.paths.outputs.ios == 'true' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
  "frontend-validation":
    "needs.paths.outputs.validation_lanes != '[]' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
  "frontend-bundle":
    "needs.paths.outputs.frontend_bundle == 'true' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
  "frontend-e2e-build":
    "needs.paths.outputs.e2e == 'true' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
  "frontend-e2e":
    "needs.paths.outputs.e2e == 'true' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
  "frontend-e2e-agentic":
    "needs.paths.outputs.agentic == 'true' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
  "windows-conformance":
    "needs.paths.outputs.windows == 'true' && (github.event_name != 'workflow_dispatch' || github.sha == inputs.expected_sha)",
};
for (const [jobName, guard] of Object.entries(expectedSubordinateJobGuards)) {
  assert.equal(
    ciWorkflow.jobs[jobName].if,
    guard,
    `${jobName} must not run a recovery dispatch after the branch head moves`,
  );
}
assert.equal(
  frontendBuild.if,
  "always()",
  "Frontend build must always report rather than skip a mismatched recovery dispatch as success",
);
for (const job of [prChecks, frontendBuild]) {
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
  "pnpm check:ui-consistency",
  "pnpm test:app",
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
assert.match(prerequisite.run, /test "\$IOS_RESULT" = "success"/);
assert.equal(prerequisite.env.PR_CHECKS_RESULT, "${{ needs.pr-checks.result }}");
assert.match(prerequisite.run, /test "\$PR_CHECKS_RESULT" = "success"/);
assert.match(prerequisite.run, /test "\$FRONTEND_VALIDATION_RESULT" = "success"/);
assert.match(prerequisite.run, /test "\$FRONTEND_BUNDLE_RESULT" = "success"/);
assert.match(prerequisite.run, /test "\$FRONTEND_E2E_RESULT" = "success"/);
assert.match(prerequisite.run, /test "\$FRONTEND_E2E_AGENTIC_RESULT" = "success"/);
assert.equal(prerequisite.env.WINDOWS_CONFORMANCE_RESULT, "${{ needs.windows-conformance.result }}");
assert.match(prerequisite.run, /test "\$WINDOWS_CONFORMANCE_RESULT" = "success"/);
const aggregateEnvironment = {
  ...process.env,
  PATHS_RESULT: "success",
  FRONTEND_ENABLED: "true",
  API_ENABLED: "true",
  API_RESULT: "success",
  PR_CHECKS_RESULT: "success",
  VALIDATION_LANES: '[{"name":"protocol conformance","command":"test:conformance"}]',
  FRONTEND_VALIDATION_RESULT: "success",
  FRONTEND_BUNDLE_ENABLED: "true",
  FRONTEND_BUNDLE_RESULT: "success",
  WINDOWS_ENABLED: "true",
  WINDOWS_CONFORMANCE_RESULT: "success",
  E2E_ENABLED: "true",
  FRONTEND_E2E_RESULT: "success",
  AGENTIC_ENABLED: "true",
  FRONTEND_E2E_AGENTIC_RESULT: "success",
  IOS_ENABLED: "true",
  IOS_RESULT: "success",
};
for (const field of [
  "PATHS_RESULT",
  "API_RESULT",
  "PR_CHECKS_RESULT",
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
assert.equal(spawnSync("bash", ["-c", prerequisite.run], {
  env: {
    ...aggregateEnvironment,
    FRONTEND_ENABLED: "false",
    API_ENABLED: "false",
    API_RESULT: "skipped",
    PR_CHECKS_RESULT: "skipped",
    VALIDATION_LANES: "[]",
    FRONTEND_VALIDATION_RESULT: "skipped",
    FRONTEND_BUNDLE_ENABLED: "false",
    FRONTEND_BUNDLE_RESULT: "skipped",
    WINDOWS_ENABLED: "false",
    WINDOWS_CONFORMANCE_RESULT: "skipped",
    E2E_ENABLED: "false",
    FRONTEND_E2E_RESULT: "skipped",
    AGENTIC_ENABLED: "false",
    FRONTEND_E2E_AGENTIC_RESULT: "skipped",
    IOS_ENABLED: "false",
    IOS_RESULT: "skipped",
  },
}).status, 0, "genuinely unselected lanes do not block documentation-only changes");
// Unselected frontend sub-lanes (API tests / bundle build) pass when explicitly
// false, while missing/empty sub-lane flags fail closed.
assert.equal(spawnSync("bash", ["-c", prerequisite.run], {
  env: {
    ...aggregateEnvironment,
    API_ENABLED: "false",
    API_RESULT: "skipped",
    FRONTEND_BUNDLE_ENABLED: "false",
    FRONTEND_BUNDLE_RESULT: "skipped",
  },
}).status, 0, "unselected frontend sub-lanes do not block a frontend PR");
assert.notEqual(spawnSync("bash", ["-c", prerequisite.run], {
  env: { ...aggregateEnvironment, API_ENABLED: "", API_RESULT: "skipped" },
}).status, 0, "missing API_ENABLED fails closed when frontend is enabled");
assert.notEqual(spawnSync("bash", ["-c", prerequisite.run], {
  env: { ...aggregateEnvironment, FRONTEND_BUNDLE_ENABLED: "", FRONTEND_BUNDLE_RESULT: "skipped" },
}).status, 0, "missing FRONTEND_BUNDLE_ENABLED fails closed when frontend is enabled");
// A frontend change that selects none of the slice lanes passes without them,
// and a lost selector output fails closed rather than skipping the matrix.
assert.equal(spawnSync("bash", ["-c", prerequisite.run], {
  env: {
    ...aggregateEnvironment,
    VALIDATION_LANES: "[]",
    FRONTEND_VALIDATION_RESULT: "skipped",
    WINDOWS_ENABLED: "false",
    WINDOWS_CONFORMANCE_RESULT: "skipped",
    AGENTIC_ENABLED: "false",
    FRONTEND_E2E_AGENTIC_RESULT: "skipped",
  },
}).status, 0, "unselected slice lanes do not block a frontend change");
assert.notEqual(spawnSync("bash", ["-c", prerequisite.run], {
  env: { ...aggregateEnvironment, VALIDATION_LANES: "", FRONTEND_VALIDATION_RESULT: "skipped" },
}).status, 0, "a missing lane list cannot skip the validation matrix");
// A pull request that changes no spec selects no browser job (#6822): the
// gate passes without one, and still fails when a selected one was skipped.
const noBrowserJob = {
  ...aggregateEnvironment,
  E2E_ENABLED: "false",
  FRONTEND_E2E_RESULT: "skipped",
  AGENTIC_ENABLED: "false",
  FRONTEND_E2E_AGENTIC_RESULT: "skipped",
};
assert.equal(spawnSync("bash", ["-c", prerequisite.run], { env: noBrowserJob }).status, 0,
  "a frontend change that selects no spec does not wait for a browser job");
assert.notEqual(spawnSync("bash", ["-c", prerequisite.run], { env: { ...noBrowserJob, E2E_ENABLED: "true" } }).status, 0,
  "a selected browser job that was skipped cannot pass");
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

const sharedWindowsActionPath = ".github/actions/validate-windows-native";
const sharedWindowsAction = parse(await readFile(
  new URL("../.github/actions/validate-windows-native/action.yml", import.meta.url), "utf8",
));
const fullValidationWorkflow = parse(await readFile(
  new URL("../.github/workflows/full-validation.yml", import.meta.url), "utf8",
));
assert.equal(sharedWindowsAction.runs.using, "composite");
const nativeChecks = sharedWindowsAction.runs.steps.filter((step) => step.shell === "pwsh");
assert.equal(nativeChecks.length, 7, "the shared action runs all seven native checks");
for (const step of nativeChecks) {
  assert.match(step.run, /cargo test[^\n]+--locked/);
  assert.match(step.run, /\$LASTEXITCODE/);
  assert.match(step.run, /test result: ok/);
}
const releaseWindows = releaseWorkflow.jobs["release-windows-native"];
const candidateWindows = fullValidationWorkflow.jobs["windows-native"];
for (const [job, sourceRef] of [
  [releaseWindows, "${{ needs.source-version.outputs.release-commit }}"],
  [candidateWindows, "${{ inputs.ref }}"],
]) {
  assert.equal(job["runs-on"], "windows-latest");
  const [source, tooling] = job.steps;
  const validate = job.steps.find(step => step.uses === `./.workflow-tooling/${sharedWindowsActionPath}`);
  assert.ok(source.uses.startsWith("actions/checkout@"));
  assert.equal(source.with.ref, sourceRef);
  assert.equal(source.with.path, undefined, "the release source stays in the workspace root");
  assert.ok(tooling.uses.startsWith("actions/checkout@"));
  assert.deepEqual(tooling.with, {
    ref: "${{ github.workflow_sha }}",
    path: ".workflow-tooling",
    "sparse-checkout": sharedWindowsActionPath,
    "persist-credentials": false,
  });
  assert.equal(validate.uses, `./.workflow-tooling/${sharedWindowsActionPath}`);
  assert.match(job.steps.find(step => step.name === "Test Windows upgrade diagnostics fixture").run, /windows-upgrade-diagnostics\.test\.ps1/);
}
assert.equal(releaseWindows.steps.length, 6);
assert.equal(candidateWindows.steps.length, 8, "candidate-only startup checks still run before upgrade diagnostics");

console.log("ci-recovery-workflow.test.mjs: ok");
