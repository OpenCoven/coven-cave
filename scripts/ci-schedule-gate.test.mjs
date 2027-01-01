import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parse } from "yaml";

import {
  isNonTranscriptPath,
  shouldRunIosTranscriptPr,
  shouldRunScheduledWorkflow,
} from "./ci-schedule-gate.mjs";

const HEAD_A = "a".repeat(40);
const HEAD_B = "b".repeat(40);
const TUE_UTC = new Date("2026-12-15T09:11:00Z"); // Tuesday
const MON_UTC = new Date("2026-12-14T09:11:00Z"); // Monday

test("iOS transcript PR gate skips provably non-transcript iOS changes", () => {
  for (const files of [
    ["apps/ios/CovenCave/CovenCaveWidgets/CovenCaveWidgets.swift"],
    ["apps/ios/CovenCave/CovenCave/Views/SettingsView.swift", "apps/ios/CovenCave/CovenCave/Views/ConnectionView.swift"],
    ["apps/ios/CovenCave/CovenCave/State/AppModel+Tasks.swift", "apps/ios/CovenCave/CovenCaveTests/CaveClientRetryTests.swift"],
    ["apps/ios/CovenCave/CovenCave/Voice/LiveVoiceCallState.swift", "apps/ios/CovenCave/CovenCave/Views/Voice/LiveVoiceCallView.swift"],
    ["apps/ios/CovenCave/CovenCave/LiveActivity/LiveActivityManager.swift", "apps/ios/CovenCave/CovenCave/Security/AppLock.swift"],
  ]) {
    const decision = shouldRunIosTranscriptPr(files);
    assert.equal(decision.run, false, `${files.join(", ")} should skip transcript UI suite`);
  }
});

test("iOS transcript PR gate fails closed for transcript, shared, unknown, or missing paths", () => {
  for (const files of [
    ["apps/ios/CovenCave/CovenCave/Views/ChatView.swift"],
    ["apps/ios/CovenCave/CovenCave/Views/MessageBubble.swift"],
    ["apps/ios/CovenCave/CovenCave/Views/MarkdownWebView.swift"],
    ["apps/ios/CovenCave/CovenCave/State/ChatScrollState.swift"],
    ["apps/ios/CovenCave/CovenCave/State/AppModel.swift"],
    ["apps/ios/CovenCave/CovenCave/State/AppModel+Threads.swift"],
    ["apps/ios/CovenCave/CovenCave/Theme/Theme.swift"],
    ["apps/ios/CovenCave/CovenCave/Performance/CavePerformance.swift"],
    ["apps/ios/CovenCave/project.yml"],
    ["apps/ios/CovenCave/CovenCaveTests/ChatScrollStateTests.swift"],
    ["apps/ios/CovenCave/CovenCaveUITests/ChatScrollingUITests.swift"],
    ["apps/ios/CovenCave/CovenCave/Views/BrandNewUnknownView.swift"],
    ["packages/ios-markdown/src/index.ts"],
    ["scripts/build-ios-markdown.mjs"],
    ["scripts/ios-native-command.py"],
    [".github/workflows/ios-transcript-regression.yml"],
    ["scripts/ci-schedule-gate.mjs"],
    ["apps/ios/CovenCave/CovenCave/Views/SettingsView.swift", "apps/ios/CovenCave/CovenCave/Views/ChatView.swift"],
    [],
    null,
  ]) {
    const decision = shouldRunIosTranscriptPr(files);
    assert.equal(decision.run, true, `${JSON.stringify(files)} must run transcript UI suite`);
  }
  assert.equal(isNonTranscriptPath(""), false);
});

test("scheduled gate runs on weekly drift day, on watched changes, and on missing evidence", () => {
  const watchRegex = /^(?:apps\/ios\/|packages\/ios-markdown\/|scripts\/build-ios-markdown\.mjs$)/;

  // Monday UTC always runs (weekly runner/Xcode drift heartbeat) even if HEAD is identical.
  assert.equal(
    shouldRunScheduledWorkflow({
      headSha: HEAD_A,
      lastSuccessSha: HEAD_A,
      changedPaths: [],
      watchRegex,
      nowUtc: MON_UTC,
    }).run,
    true,
  );

  // Tuesday UTC skips when HEAD is unchanged or only non-watched files changed.
  assert.equal(
    shouldRunScheduledWorkflow({
      headSha: HEAD_A,
      lastSuccessSha: HEAD_A,
      changedPaths: [],
      watchRegex,
      nowUtc: TUE_UTC,
    }).run,
    false,
  );
  assert.equal(
    shouldRunScheduledWorkflow({
      headSha: HEAD_B,
      lastSuccessSha: HEAD_A,
      changedPaths: ["src/components/chat-view.tsx", "docs/README.md"],
      watchRegex,
      nowUtc: TUE_UTC,
    }).run,
    false,
  );

  // Tuesday UTC runs when a watched path changed.
  assert.equal(
    shouldRunScheduledWorkflow({
      headSha: HEAD_B,
      lastSuccessSha: HEAD_A,
      changedPaths: ["docs/README.md", "apps/ios/CovenCave/CovenCave/Views/ChatView.swift"],
      watchRegex,
      nowUtc: TUE_UTC,
    }).run,
    true,
  );

  // Missing prior SHA or failed diff fails closed.
  assert.equal(
    shouldRunScheduledWorkflow({
      headSha: HEAD_B,
      lastSuccessSha: null,
      changedPaths: null,
      watchRegex,
      nowUtc: TUE_UTC,
    }).run,
    true,
  );
  assert.equal(
    shouldRunScheduledWorkflow({
      headSha: HEAD_B,
      lastSuccessSha: HEAD_A,
      changedPaths: null,
      watchRegex,
      nowUtc: TUE_UTC,
    }).run,
    true,
  );
});

test("scheduled heavy workflows gate execution behind the lightweight Ubuntu gate job", async () => {
  for (const [file, targetJobs] of [
    ["../.github/workflows/ios-transcript-regression.yml", ["transcript"]],
    ["../.github/workflows/ios-release-toolchain.yml", ["compile"]],
    ["../.github/workflows/nightly-validation.yml", ["validate"]],
    ["../.github/workflows/cave-performance.yml", ["stream", "shell", "journeys", "doctor", "report"]],
  ]) {
    const wf = parse(await readFile(new URL(file, import.meta.url), "utf8"));
    assert.ok(wf.jobs.gate, `${file} defines a lightweight gate job`);
    assert.equal(wf.jobs.gate["runs-on"], "ubuntu-latest");
    assert.equal(wf.jobs.gate["timeout-minutes"], 5);
    assert.deepEqual(wf.jobs.gate.permissions, { actions: "read", contents: "read" });
    assert.equal(wf.jobs.gate.outputs.run, "${{ steps.gate.outputs.run }}");
    for (const targetJob of targetJobs) {
      assert.equal(wf.jobs[targetJob].needs, "gate", `${file} job.${targetJob} needs gate`);
      assert.equal(wf.jobs[targetJob].if, "needs.gate.outputs.run == 'true'", `${file} job.${targetJob} checks gate output`);
    }
  }
});
