import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

import { selectionOutputs } from "./ci-paths.mjs";
import { ALL_CODEQL_LANGUAGES, selectCodeqlLanguages } from "./codeql-languages.mjs";
import { shouldRunIosTranscriptPr, shouldRunScheduledWorkflow } from "./ci-schedule-gate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKFLOWS_DIR = path.join(ROOT, ".github", "workflows");
const ACTIONS_DIR = path.join(ROOT, ".github", "actions");
const PINNED_ACTION_RE = /@[0-9a-f]{40}$/;

function loadWorkflows() {
  return readdirSync(WORKFLOWS_DIR)
    .filter((file) => file.endsWith(".yml") || file.endsWith(".yaml"))
    .sort()
    .map((file) => ({
      file,
      doc: parse(readFileSync(path.join(WORKFLOWS_DIR, file), "utf8")),
    }));
}

test("every GitHub Actions workflow declares top-level permissions and SHA-pins external actions", () => {
  const workflows = loadWorkflows();
  assert.ok(workflows.length >= 15, `expected repository workflows, found ${workflows.length}`);

  for (const { file, doc } of workflows) {
    assert.ok(
      doc.permissions && typeof doc.permissions === "object",
      `${file} must declare explicit top-level permissions`,
    );

    for (const [jobId, job] of Object.entries(doc.jobs ?? {})) {
      if (job.uses && !job.uses.startsWith("./")) {
        assert.match(job.uses, PINNED_ACTION_RE, `${file} job.${jobId} reusable workflow must be SHA-pinned`);
      }
      for (const step of job.steps ?? []) {
        if (!step.uses || step.uses.startsWith("./")) continue;
        assert.match(step.uses, PINNED_ACTION_RE, `${file} job.${jobId} step uses ${step.uses} must be SHA-pinned`);
      }
    }
  }

  for (const entry of readdirSync(ACTIONS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const actionFile = path.join(ACTIONS_DIR, entry.name, "action.yml");
    const doc = parse(readFileSync(actionFile, "utf8"));
    for (const step of doc.runs?.steps ?? []) {
      if (!step.uses || step.uses.startsWith("./")) continue;
      assert.match(step.uses, PINNED_ACTION_RE, `.github/actions/${entry.name}/action.yml step ${step.uses} must be SHA-pinned`);
    }
  }
});

test("every non-release workflow job has an explicit timeout-minutes and PR workflows declare concurrency", () => {
  for (const { file, doc } of loadWorkflows()) {
    const triggers = doc.on && typeof doc.on === "object" ? Object.keys(doc.on) : [];
    if (triggers.includes("pull_request")) {
      assert.ok(
        doc.concurrency && typeof doc.concurrency === "object" && doc.concurrency.group,
        `${file} triggers on pull_request and must declare concurrency.group`,
      );
    }

    // release.yml is governed by separate release contract suites and approval gates.
    if (file === "release.yml") continue;

    for (const [jobId, job] of Object.entries(doc.jobs ?? {})) {
      if (job.uses) continue;
      assert.ok(
        job["timeout-minutes"] !== undefined && job["timeout-minutes"] !== null && job["timeout-minutes"] !== "",
        `${file} job.${jobId} must declare an explicit timeout-minutes`,
      );
    }
  }
});

test("dynamic workflow selectors preserve fail-closed and ci:full invariants", () => {
  const emptyClosures = { conformance: new Set(), windows: new Set(), canary: new Set() };
  const emptySubs = { api: new Set(), mobile: new Set(), bundleScripts: new Set() };
  for (const outputs of [
    selectionOutputs(["docs/README.md"], { full: true, closures: emptyClosures, subClosures: emptySubs }),
    selectionOutputs(null, { closures: emptyClosures, subClosures: emptySubs }),
  ]) {
    for (const key of ["frontend", "api_tests", "mobile_tests", "frontend_bundle", "rust", "e2e", "ios", "docs", "conformance", "windows", "canary", "agentic"]) {
      assert.equal(outputs[key], true, `ci-paths fail-closed/full must enable ${key}`);
    }
  }

  assert.deepEqual(selectCodeqlLanguages(null, { eventName: "push" }), ALL_CODEQL_LANGUAGES);
  assert.deepEqual(selectCodeqlLanguages(["docs/README.md"], { eventName: "schedule" }), ALL_CODEQL_LANGUAGES);

  assert.equal(shouldRunIosTranscriptPr(null).run, true);
  assert.equal(shouldRunIosTranscriptPr([]).run, true);
  assert.equal(
    shouldRunScheduledWorkflow({
      headSha: "a".repeat(40),
      lastSuccessSha: null,
      changedPaths: null,
      watchRegex: /^apps\/ios\//,
      nowUtc: new Date("2026-12-15T09:11:00Z"),
    }).run,
    true,
  );
  assert.equal(
    shouldRunScheduledWorkflow({
      headSha: "a".repeat(40),
      lastSuccessSha: "a".repeat(40),
      changedPaths: [],
      watchRegex: /^apps\/ios\//,
      nowUtc: new Date("2026-12-14T09:11:00Z"),
    }).run,
    true,
    "Monday UTC drift check runs unconditionally",
  );
});
