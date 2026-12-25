import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { ALL_CODEQL_LANGUAGES, selectCodeqlLanguages } from "./codeql-languages.mjs";

// CodeQL default setup scanned five languages on every pull-request push and
// every push to main, about 54 runs a day of five jobs each. This advanced
// setup dynamically scans only the languages touched by each push to main
// (and all five languages weekly or on unresolvable diffs), and nothing on
// pull requests (#6808; Val, 9 Dec 2026). Val switches default setup off in
// Settings → Code security; until then GitHub refuses this workflow's uploads.
const workflow = parse(
  await readFile(new URL("../.github/workflows/codeql.yml", import.meta.url), "utf8"),
);

const ALL_LANGUAGES = ["javascript-typescript", "actions", "rust", "c-cpp", "python"];
assert.deepEqual(ALL_CODEQL_LANGUAGES, ALL_LANGUAGES);

assert.equal(workflow.name, "CodeQL");
assert.deepEqual(
  Object.keys(workflow.on).sort(),
  ["push", "schedule"],
  "no pull_request trigger: pull requests run no CodeQL jobs",
);
assert.deepEqual(workflow.on.push, { branches: ["main"] });
assert.match(workflow.on.schedule?.[0]?.cron ?? "", /^\d+ \d+ \* \* [0-6]$/, "a weekly full scan");
assert.deepEqual(workflow.permissions, { contents: "read" });

const selectJob = workflow.jobs.select;
assert.ok(selectJob, "select job computes changed CodeQL languages");
assert.equal(selectJob["runs-on"], "ubuntu-latest");
assert.equal(selectJob["timeout-minutes"], 5);
assert.equal(selectJob.outputs.languages, "${{ steps.select.outputs.languages }}");
const selectCheckout = selectJob.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
assert.match(selectCheckout.uses, /@[0-9a-f]{40}$/);
assert.equal(selectCheckout.with["persist-credentials"], false);
const selectStep = selectJob.steps.find((step) => step.id === "select");
assert.match(selectStep.run, /node scripts\/codeql-languages\.mjs/);

const job = workflow.jobs.analyze;
assert.equal(job.name, "Analyze (${{ matrix.language }})");
assert.equal(job.needs, "select");
assert.equal(job.if, "needs.select.outputs.languages != '[]'");
assert.deepEqual(job.permissions, {
  actions: "read",
  contents: "read",
  "security-events": "write",
});
assert.equal(job.strategy["fail-fast"], false);
assert.equal(
  job.strategy.matrix.language,
  "${{ fromJSON(needs.select.outputs.languages) }}",
  "analyze consumes the dynamic language list from select",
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

// Selector unit coverage: weekly schedule and unresolvable diffs always fail closed.
assert.deepEqual(selectCodeqlLanguages(["docs/README.md"], { eventName: "schedule" }), ALL_LANGUAGES);
assert.deepEqual(selectCodeqlLanguages(null, { eventName: "push" }), ALL_LANGUAGES);
assert.deepEqual(selectCodeqlLanguages([], { eventName: "push" }), ALL_LANGUAGES);
assert.deepEqual(selectCodeqlLanguages([".github/workflows/codeql.yml"], { eventName: "push" }), ALL_LANGUAGES);
assert.deepEqual(selectCodeqlLanguages(["scripts/codeql-languages.mjs"], { eventName: "push" }), ALL_LANGUAGES);

// Language-specific dynamic selection on push.
assert.deepEqual(selectCodeqlLanguages(["src/components/chat-view.tsx"]), ["javascript-typescript"]);
assert.deepEqual(selectCodeqlLanguages(["package.json"]), ["javascript-typescript"]);
assert.deepEqual(selectCodeqlLanguages([".github/workflows/ci.yml"]), ["actions"]);
assert.deepEqual(selectCodeqlLanguages(["src-tauri/src/main.rs"]), ["rust"]);
assert.deepEqual(selectCodeqlLanguages(["native/helper.cpp"]), ["c-cpp"]);
assert.deepEqual(selectCodeqlLanguages(["scripts/ios-native-command.py"]), ["python"]);
assert.deepEqual(
  selectCodeqlLanguages(["src/lib/a.ts", ".github/actions/setup-cave-node/action.yml", "src-tauri/Cargo.toml"]),
  ["javascript-typescript", "actions", "rust"],
);
assert.deepEqual(
  selectCodeqlLanguages(["docs/guide.md", "src/styles/cave-chat.css", "apps/ios/CovenCave/CovenCave/Views/ChatView.swift"]),
  [],
  "non-CodeQL changes skip CodeQL push scans while weekly schedule stays whole",
);

console.log("codeql-workflow.test.mjs: ok");
