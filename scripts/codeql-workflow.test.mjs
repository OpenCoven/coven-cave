import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";

// CodeQL default setup scanned five languages on every pull-request push and
// every push to main, about 54 runs a day of five jobs each. This advanced
// setup scans all five languages on each push to main and weekly, and nothing
// on pull requests (#6808; Val, 9 Dec 2026). Val switches default setup off in
// Settings → Code security; until then GitHub refuses this workflow's uploads.
const workflow = parse(
  await readFile(new URL("../.github/workflows/codeql.yml", import.meta.url), "utf8"),
);

const ALL_LANGUAGES = ["javascript-typescript", "actions", "rust", "c-cpp", "python"];

assert.equal(workflow.name, "CodeQL");
assert.deepEqual(
  Object.keys(workflow.on).sort(),
  ["push", "schedule"],
  "no pull_request trigger: pull requests run no CodeQL jobs",
);
assert.deepEqual(workflow.on.push, { branches: ["main"] });
assert.match(workflow.on.schedule?.[0]?.cron ?? "", /^\d+ \d+ \* \* [0-6]$/, "a weekly full scan");
assert.deepEqual(workflow.permissions, { contents: "read" });

const job = workflow.jobs.analyze;
assert.equal(job.name, "Analyze (${{ matrix.language }})");
assert.deepEqual(job.permissions, {
  actions: "read",
  contents: "read",
  "security-events": "write",
});
assert.equal(job.strategy["fail-fast"], false);
assert.deepEqual(
  job.strategy.matrix.language,
  ALL_LANGUAGES,
  "every run scans all five languages, so main keeps one analysis per category",
);

const uses = job.steps.map((step) => step.uses).filter(Boolean);
for (const action of uses) {
  assert.match(action, /@[0-9a-f]{40}$/, `${action} is pinned to a commit`);
}
const init = job.steps.find((step) => step.uses?.startsWith("github/codeql-action/init@"));
const analyze = job.steps.find((step) => step.uses?.startsWith("github/codeql-action/analyze@"));
assert.ok(init && analyze, "the job initialises and analyses");
assert.equal(init.uses.split("@")[1], analyze.uses.split("@")[1], "init and analyze use one CodeQL release");
assert.equal(init.with.languages, "${{ matrix.language }}");
assert.equal(init.with["build-mode"], "none");
assert.equal(analyze.with.category, "/language:${{ matrix.language }}");
const checkout = job.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
assert.equal(checkout.with["persist-credentials"], false);

console.log("codeql-workflow.test.mjs: ok");
