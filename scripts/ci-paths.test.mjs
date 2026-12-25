import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  AGENTIC_SPECS,
  BUNDLE_SCRIPT_ENTRIES,
  classifyCiPaths,
  E2E_SPEC_LIMIT,
  e2eGraph,
  frontendSubClosures,
  importClosure,
  laneClosures,
  selectChangedSpecs,
  selectFrontendSubLanes,
  selectionOutputs,
  selectValidationLanes,
} from "./ci-paths.mjs";

const SCRIPT = fileURLToPath(new URL("./ci-paths.mjs", import.meta.url));

function git(args, cwd) {
  const res = spawnSync("git", args, { encoding: "utf8", cwd });
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${res.stderr || res.stdout}`);
  }
  return res.stdout.trim();
}

function commitFile(repo, relPath, contents, message) {
  const target = path.join(repo, relPath);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, contents);
  git(["add", "-A"], repo);
  git(["commit", "-q", "-m", message], repo);
  return git(["rev-parse", "HEAD"], repo);
}

// A fixture "GitHub" and the checkout a Select validation job holds: a full
// clone taken when the job's checkout step ran, holding `main` as it stood
// then. `main` then moves on the remote, as it does when another pull request
// merges before the job reads the base ref's live tip.
function makeMovedBaseFixture(root) {
  const origin = path.join(root, "origin.git");
  const seed = path.join(root, "seed");
  const checkout = path.join(root, "checkout");

  git(["init", "--bare", "-q", origin]);
  git(["--git-dir", origin, "symbolic-ref", "HEAD", "refs/heads/main"]);
  git(["clone", "-q", origin, seed]);
  git(["config", "user.email", "t@t"], seed);
  git(["config", "user.name", "T"], seed);
  git(["config", "commit.gpgsign", "false"], seed);
  git(["checkout", "-q", "-b", "main"], seed);

  commitFile(seed, "README.md", "base\n", "base");
  git(["push", "-q", "-u", "origin", "main"], seed);

  git(["checkout", "-q", "-b", "pr"], seed);
  const head = commitFile(seed, "docs/guide.md", "guide\n", "pull request: docs only");
  git(["push", "-q", "origin", "pr"], seed);

  // The job's checkout step runs here: it is cloned before `main` moves.
  git(["clone", "-q", origin, checkout]);
  git(["fetch", "-q", "origin", "pr"], checkout);

  git(["checkout", "-q", "main"], seed);
  const movedBase = commitFile(seed, "src/app/page.tsx", "export {};\n", "another pull request merges");
  git(["push", "-q", "origin", "main"], seed);

  return { checkout, head, movedBase };
}

function runSelector(cwd, base, head) {
  return spawnSync(process.execPath, [SCRIPT, "--base", base, "--head", head], { encoding: "utf8", cwd });
}

// The selector prints one `key=value` line per GitHub output.
function selectorOutputs(stdout) {
  return Object.fromEntries(stdout.trim().split("\n").map((line) => line.split(/=(.*)/s, 2)));
}

test("documentation changes run the docs contract and nothing heavier", () => {
  assert.deepEqual(classifyCiPaths(["docs/ci.md", "README.md"]), {
    frontend: false,
    rust: false,
    e2e: false,
    ios: false,
    docs: true,
  });
  // A root markdown file is not under docs/, so it stays fully baseline.
  assert.equal(classifyCiPaths(["README.md"]).docs, false);
});

test("workflow and script changes run their validation lanes", () => {
  assert.equal(classifyCiPaths([".github/actions/example/action.yml"]).frontend, true);
  assert.deepEqual(classifyCiPaths([".github/workflows/ci.yml"]), {
    frontend: true,
    rust: true,
    e2e: false,
    ios: true,
    docs: false,
  });
  assert.deepEqual(classifyCiPaths([".github/actions/setup-cave-node/action.yml"]), {
    frontend: true,
    rust: false,
    e2e: true,
    ios: true,
    docs: false,
  });
  assert.equal(classifyCiPaths([".github/workflows/full-validation.yml"]).rust, true);
  assert.deepEqual(classifyCiPaths([".github/actions/validate-windows-native/action.yml"]), {
    frontend: true,
    rust: true,
    e2e: false,
    ios: false,
    docs: false,
  });
  assert.equal(classifyCiPaths(["scripts/rust-doctest-ci.test.mjs"]).rust, true);
  assert.equal(classifyCiPaths(["scripts/run-tests.mjs"]).frontend, true);
  assert.equal(classifyCiPaths(["scripts/run-tests.mjs"]).ios, false);
  // The teardown helper decides whether the hosted iOS lane's harness passes
  // or crashes (#6340), so a helper-only change must run that lane.
  assert.equal(classifyCiPaths(["scripts/native-harness-teardown.mjs"]).ios, true);
  assert.equal(classifyCiPaths(["scripts/native-harness-teardown.test.mjs"]).ios, true);
});

test("native command owner-only changes run the native harness qualification", () => {
  for (const file of [
    "scripts/native-harness-command.mjs",
    "scripts/native-harness-command.py",
    "scripts/native-harness-command.test.mjs",
  ]) {
    assert.equal(classifyCiPaths([file]).ios, true, file);
    assert.equal(classifyCiPaths([file]).frontend, true, file);
  }
});

test("standalone continuity sources always run the lightweight docs contracts", () => {
  for (const file of [
    "AGENTS.md",
    "CLAUDE.md",
    ".agents/skills/work-continuity/SKILL.md",
    ".agents/skills/work-continuity/agents/openai.yaml",
    ".agents/skills/work-continuity/evals/scenarios.json",
  ]) {
    assert.deepEqual(classifyCiPaths([file]), {
      frontend: false,
      rust: false,
      e2e: false,
      ios: false,
      docs: true,
    }, file);
  }
  assert.equal(classifyCiPaths(["nested/AGENTS.md"]).docs, false);
  assert.equal(classifyCiPaths([".agents/skills/unrelated/SKILL.md"]).docs, false);
});

test("protocol changes run conformance in normal Linux pull-request CI", () => {
  assert.equal(
    classifyCiPaths(["schemas/research/v1/run-manifest.schema.json"]).frontend,
    true,
  );

  const workflow = readFileSync(
    new URL("../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  const frontendValidation = workflow.match(
    /^  frontend-validation:\n[\s\S]*?(?=^  [a-z][a-z-]+:\n)/m,
  )?.[0];
  assert.ok(frontendValidation, "CI must retain the frontend validation job");
  assert.match(workflow, /^  pull_request:\n/m);
  assert.match(frontendValidation, /^    runs-on: ubuntu-latest$/m);
  assert.match(frontendValidation, /validation: \$\{\{ fromJSON\(needs\.paths\.outputs\.validation_lanes\) \}\}/);
  // A protocol schema change selects the conformance lane (#6805).
  const outputs = selectionOutputs(["schemas/research/v1/run-manifest.schema.json"]);
  assert.equal(outputs.conformance, true);
  assert.deepEqual(JSON.parse(outputs.validation_lanes).map((lane) => lane.command), ["test:conformance"]);
});

test("PR checks cannot silently skip suites after an earlier failure (cave-t8p1a)", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  const prChecks = workflow.match(/^  pr-checks:\n[\s\S]*?(?=^  [a-z][a-z-]+:\n)/m)?.[0];
  assert.ok(prChecks, "CI must retain the PR checks job");
  assert.match(
    prChecks,
    /^      - id: app-suite\n        name: [^\n]+\n        if: success\(\) \|\| failure\(\)\n        run: /m,
    "app-suite must run unless the job was cancelled, so an earlier failure cannot skip it",
  );
  assert.match(
    prChecks,
    /^      - id: mobile-suite\n        name: [^\n]+\n        if: \(success\(\) \|\| failure\(\)\) && needs\.paths\.outputs\.mobile_tests == 'true'\n        run: /m,
    "mobile-suite must run when mobile_tests is selected even after an earlier failure",
  );
  assert.match(
    prChecks,
    /- Suites: app=\$APP_OUTCOME mobile=\$MOBILE_OUTCOME/,
    "the summary must name each suite outcome so a skipped suite is distinguishable from a passed one",
  );
});

test("editing E2E's own browser setup runs E2E (#5722, #6191)", () => {
  for (const file of [
    "scripts/install-playwright-ci.sh",
    "scripts/install-playwright-ci.test.mjs",
    "scripts/playwright-ci-image.sh",
    "scripts/playwright-ci-image.test.mjs",
  ]) {
    assert.equal(classifyCiPaths([file]).e2e, true, `${file} must run E2E validation`);
  }
  assert.equal(classifyCiPaths(["scripts/install-playwright-ci.sh.bak"]).e2e, false);
  assert.equal(classifyCiPaths(["scripts/playwright-ci-image.sh.bak"]).e2e, false);
  assert.equal(classifyCiPaths(["scripts/run-tests.mjs"]).e2e, false);
});

test("bumping the pinned Coven release runs Automations and native TCP gates (#5217)", () => {
  assert.deepEqual(
    classifyCiPaths([
      "fixtures/coven-automations-release/package.json",
      "fixtures/coven-automations-release/package-lock.json",
    ]),
    { frontend: true, rust: false, e2e: false, ios: true, docs: false },
  );
  assert.equal(classifyCiPaths(["fixtures/phase-4/weaves.json"]).frontend, false);
});

test("Rust-only changes avoid frontend and E2E work", () => {
  assert.deepEqual(classifyCiPaths(["src-tauri/src/main.rs"]), {
    frontend: false,
    rust: true,
    e2e: false,
    ios: false,
    docs: false,
  });
});

test("user-facing frontend changes include E2E", () => {
  assert.deepEqual(classifyCiPaths(["src/components/chat.tsx"]), {
    frontend: true,
    rust: false,
    e2e: true,
    ios: false,
    docs: false,
  });
});

test("shared dependency changes exercise every relevant web gate", () => {
  assert.deepEqual(classifyCiPaths(["pnpm-lock.yaml", "src-tauri/Cargo.lock"]), {
    frontend: true,
    rust: true,
    e2e: true,
    ios: true,
    docs: false,
  });
});

test("root runtime hooks receive frontend and end-to-end validation", () => {
  assert.deepEqual(classifyCiPaths(["instrumentation.ts"]), {
    frontend: true,
    rust: false,
    e2e: true,
    ios: false,
    docs: false,
  });
});

test("iOS sources and generators request the macOS build", () => {
  assert.deepEqual(classifyCiPaths(["apps/ios/CovenCave/CovenCave/State/AppModel.swift"]), {
    frontend: false,
    rust: false,
    e2e: false,
    ios: true,
    docs: false,
  });
  for (const path of [
    "scripts/ios-xcodegen.sh",
    "scripts/build-ios-markdown.mjs",
    "scripts/ci-paths.mjs",
    // The XCTest gate's own machinery (cave-ac372). Editing the script that
    // decides whether the suite ran must run the job that would catch a
    // mistake in it; before this, it ran everything except that job.
    "scripts/ios-select-simulator.mjs",
    "scripts/ios-select-simulator.test.mjs",
    "scripts/ios-xctest-summary.mjs",
    "scripts/ios-xctest-summary.test.mjs",
    "scripts/ios-build-ci.test.mjs",
    "scripts/runtime-activity-native-transport.mjs",
    "scripts/client-v1-conformance.mjs",
    "scripts/coven-automations-release-canary.ts",
    "fixtures/coven-automations-release/package.json",
    "fixtures/coven-automations-release/package-lock.json",
  ]) {
    assert.equal(classifyCiPaths([path]).ios, true, path);
  }
  assert.equal(classifyCiPaths(["scripts/ci-paths.test.mjs"]).ios, false, "test-only ci-paths edits skip macOS");
});

test("scripts/run-tests.mjs triggers conformance only, not Windows or canary", () => {
  const closures = {
    conformance: new Set(["scripts/cross-environment.test.ts"]),
    windows: new Set(["scripts/client-v1-conformance.test.mjs"]),
    canary: new Set(["scripts/coven-automations-release-canary.ts"]),
  };
  assert.deepEqual(
    selectValidationLanes(["scripts/run-tests.mjs"], { closures }),
    { conformance: true, windows: false, canary: false, agentic: false },
  );
});

test("frontend sub-lanes skip unrelated API, mobile, and bundle work while failing closed", () => {
  const subClosures = {
    api: new Set(["src/app/api/foo/route.ts", "src/lib/shared-api.ts"]),
    mobile: new Set(["src/components/mobile-shell.tsx"]),
    bundleScripts: new Set(["scripts/bundle-budget.mjs", "scripts/next-build.mjs"]),
  };

  assert.deepEqual(
    selectFrontendSubLanes([".github/workflows/sync-runtimes.yml"], { frontend: true, subClosures }),
    { api_tests: false, mobile_tests: false, frontend_bundle: false },
  );
  assert.deepEqual(
    selectFrontendSubLanes(["src/components/foo.test.ts"], { frontend: true, subClosures }),
    { api_tests: false, mobile_tests: false, frontend_bundle: false },
  );
  assert.deepEqual(
    selectFrontendSubLanes(["scripts/unrelated-maintenance.mjs"], { frontend: true, subClosures }),
    { api_tests: false, mobile_tests: false, frontend_bundle: false },
  );
  for (const file of ["scripts/bundle-budget.mjs", "scripts/sidecar-runtime-budget.json"]) {
    assert.equal(
      selectFrontendSubLanes([file], { frontend: true, subClosures }).frontend_bundle,
      true,
      file,
    );
  }
  assert.deepEqual(
    selectFrontendSubLanes(["src/components/desktop-only.tsx"], { frontend: true, subClosures }),
    { api_tests: false, mobile_tests: false, frontend_bundle: true },
  );
  assert.deepEqual(
    selectFrontendSubLanes(["src/components/mobile-shell.tsx"], { frontend: true, subClosures }),
    { api_tests: false, mobile_tests: true, frontend_bundle: true },
  );
  assert.deepEqual(
    selectFrontendSubLanes(["src/app/api/chat/send/route.ts"], { frontend: true, subClosures }),
    { api_tests: true, mobile_tests: false, frontend_bundle: true },
  );
  for (const shared of ["package.json", "pnpm-lock.yaml", ".github/workflows/ci.yml", "scripts/ci-paths.mjs"]) {
    assert.deepEqual(
      selectFrontendSubLanes([shared], { frontend: true, subClosures }),
      { api_tests: true, mobile_tests: true, frontend_bundle: true },
      shared,
    );
  }
  assert.equal(
    selectFrontendSubLanes(["custom-root-config.ts"], { frontend: true, subClosures }).frontend_bundle,
    true,
    "unknown root files fail closed into frontend_bundle",
  );
  assert.deepEqual(
    selectFrontendSubLanes(["docs/x.md"], { frontend: false, full: true, subClosures }),
    { api_tests: true, mobile_tests: true, frontend_bundle: true },
    "ci:full enables every frontend sub-lane",
  );
  assert.deepEqual(
    selectFrontendSubLanes(["docs/x.md"], { frontend: false, subClosures }),
    { api_tests: false, mobile_tests: false, frontend_bundle: false },
  );

  const realSubs = frontendSubClosures();
  for (const entry of BUNDLE_SCRIPT_ENTRIES) {
    assert.ok(realSubs.bundleScripts.has(entry), `bundleScripts closure includes ${entry}`);
  }
  assert.ok(realSubs.api.size > 500, "api closure covers SUITES.api");
  assert.ok(realSubs.mobile.size > 100, "mobile closure covers SUITES.mobile");
});

test("public client v1 changes run Cave API, E2E, and documentation validation", () => {
  for (const file of [
    "src/lib/server/client-v1/contract.ts",
    "src/lib/server/client-v1/discovery.test.ts",
    "src/lib/server/client-v1/runtime.ts",
    "src/lib/server/client-v1/contract-fixture.json",
    "scripts/export-client-v1-contract.mjs",
    "scripts/export-client-v1-hpke-vectors.mjs",
    "scripts/export-client-v1-hpke-vectors.test.mjs",
    "scripts/client-v1-release-smoke.mjs",
    "scripts/client-v1-release-smoke.test.mjs",
    // The real-authority conformance harness (cave-2hjtv). It is operator-run,
    // so CI never drives it — but a change to it must still be validated by the
    // lane that owns this surface, or the harness that judges client-v1 could
    // rot without a single check noticing.
    "scripts/client-v1-conformance.mjs",
    "scripts/client-v1-conformance.test.mjs",
    "scripts/client-v1-authority-takeover.mjs",
    "scripts/client-v1-authority-takeover.test.mjs",
    "docs/workflows/client-v1-conformance.md",
    "docs/client-v1-conformance-results/2026-08-22-v0.3.9-win32.json",
    "src/app/api/client/v1/health/route.ts",
    "src/app/api/client/v1/health/route.test.ts",
    "src/app/api/api-contracts.test.ts",
    "docs/api/client-v1.md",
    ".gitattributes",
  ]) {
    const paths = classifyCiPaths([file]);
    assert.equal(paths.frontend, true, `${file} must run Cave API validation`);
    assert.equal(paths.e2e, true, `${file} must run E2E validation`);
    assert.equal(paths.docs, true, `${file} must run documentation validation`);
  }
});

test("unrelated scripts do not enter the public client v1 lane", () => {
  for (const file of [
    "scripts/client-v1-authority-takeover-notes.mjs",
    "scripts/export-client-v1-hpke-vectors-draft.mjs",
    "scripts/unrelated-maintenance.mjs",
  ]) {
    const paths = classifyCiPaths([file]);
    assert.equal(paths.frontend, true, `${file} remains an ordinary script`);
    assert.equal(paths.e2e, false, `${file} must not enter Client v1 E2E`);
    assert.equal(paths.docs, false, `${file} must not enter Client v1 docs`);
  }
});

// #6805: protocol conformance, Windows startup controls and the Automations
// release canary run when a file they import changes, not on every frontend
// pull request. Agentic E2E runs at release candidate, nightly, or on request.
test("import closure follows relative, @/ and import.meta.url references only", () => {
  const files = {
    "scripts/entry.test.mjs": 'import { a } from "./a.mjs";\nimport pkg from "yaml";\nconst w = new URL("./worker.mjs", import.meta.url);',
    "scripts/a.mjs": 'export { b } from "../src/lib/b.js";\nconst lazy = () => import("@/lib/c");',
    "scripts/worker.mjs": "",
    "src/lib/b.ts": 'import "./side-effect";\nconst x = require("./cjs.cjs");',
    "src/lib/side-effect.ts": "",
    "src/lib/cjs.cjs": "",
    "src/lib/c/index.ts": "",
    "src/lib/unrelated.ts": "",
  };
  const closure = importClosure(["scripts/entry.test.mjs"], {
    read: (file) => files[file],
    exists: (file) => Object.hasOwn(files, file),
  });
  assert.deepEqual([...closure].sort(), [
    "scripts/a.mjs",
    "scripts/entry.test.mjs",
    "scripts/worker.mjs",
    "src/lib/b.ts",
    "src/lib/c/index.ts",
    "src/lib/cjs.cjs",
    "src/lib/side-effect.ts",
  ]);
});

test("validation lanes run only when a file they import changes (#6805)", () => {
  const closures = {
    conformance: new Set(["scripts/cross-environment.test.ts", "src/lib/coven-paths.ts"]),
    windows: new Set(["scripts/client-v1-conformance.test.mjs", "src/lib/coven-paths.ts"]),
    canary: new Set(["scripts/coven-automations-release-canary.ts", "src/lib/automations/history-export.ts"]),
  };
  const none = { conformance: false, windows: false, canary: false, agentic: false };
  assert.deepEqual(selectValidationLanes(["src/components/chat.tsx", "docs/x.md"], { closures }), none);
  assert.deepEqual(selectValidationLanes(["src/lib/automations/history-export.ts"], { closures }), { ...none, canary: true });
  assert.deepEqual(selectValidationLanes(["src/lib/coven-paths.ts"], { closures }), { ...none, conformance: true, windows: true });
  for (const shared of ["package.json", "pnpm-lock.yaml", ".github/workflows/ci.yml", ".github/actions/setup-cave-node/action.yml", "scripts/ci-paths.mjs"]) {
    assert.deepEqual(selectValidationLanes([shared], { closures }), { ...none, conformance: true, windows: true, canary: true }, shared);
  }
  assert.equal(selectValidationLanes([".github/actions/validate-windows-native/action.yml"], { closures }).windows, true);
  assert.equal(selectValidationLanes(["fixtures/coven-automations-release/package.json"], { closures }).canary, true);
  assert.deepEqual(
    selectValidationLanes(["src/app/api/client/v1/status/route.ts"], { closures }),
    { ...none, conformance: true, windows: true },
    "client-v1 changes keep running both protocol lanes",
  );
  assert.deepEqual(
    selectValidationLanes(["docs/x.md"], { closures, full: true }),
    { conformance: true, windows: true, canary: true, agentic: true },
    "the ci:full label runs every lane, agentic E2E included",
  );
});

test("lane closures are computed from the real entry points", () => {
  const closures = laneClosures();
  assert.ok(closures.conformance.has("scripts/cross-environment.test.ts"));
  assert.ok(closures.windows.has("scripts/client-v1-conformance.mjs"));
  assert.ok(closures.canary.has("src/lib/automations/history-export.ts"));
  for (const [lane, closure] of Object.entries(closures)) {
    assert.ok(closure.size < 1000, `${lane} closure should be a bounded slice of the repository, got ${closure.size}`);
  }
});

test("Select validation publishes the lane matrix and honours ci:full", () => {
  const closures = {
    conformance: new Set(["src/lib/coven-paths.ts"]),
    windows: new Set(),
    canary: new Set(["src/lib/automations/history-export.ts"]),
  };
  const ui = selectionOutputs(["src/components/chat.tsx"], { closures });
  assert.equal(ui.frontend, true);
  assert.equal(ui.full, false);
  assert.equal(ui.validation_lanes, "[]");
  assert.equal(ui.windows, false);
  assert.equal(ui.agentic, false);
  // Pull requests leave the full phone projects to nightly and release, in
  // four shards instead of six (#6804).
  assert.equal(ui.phones, false);
  assert.equal(ui.e2e_shards, "[1,2,3,4]");
  assert.equal(ui.e2e_shard_total, 4);

  const canary = selectionOutputs(["src/lib/automations/history-export.ts"], { closures });
  assert.deepEqual(JSON.parse(canary.validation_lanes), [
    { name: "Automations release canary", command: "canary:automations-release" },
  ]);

  for (const everything of [selectionOutputs(["docs/x.md"], { closures, full: true }), selectionOutputs(null, { closures })]) {
    for (const key of ["frontend", "api_tests", "mobile_tests", "frontend_bundle", "rust", "e2e", "ios", "docs", "conformance", "windows", "canary", "agentic", "full", "phones"]) {
      assert.equal(everything[key], true, key);
    }
    assert.equal(everything.e2e_shards, "[1,2,3,4,5,6]");
    assert.equal(everything.e2e_shard_total, 6);
    assert.deepEqual(JSON.parse(everything.validation_lanes).map((lane) => lane.command), [
      "test:conformance",
      "canary:automations-release",
    ]);
  }
});

test("a base that moved after the checkout is fetched before the selector diffs against it (#6785)", () => {
  const root = mkdtempSync(path.join(tmpdir(), "ci-paths-moved-base-"));
  try {
    const { checkout, head, movedBase } = makeMovedBaseFixture(root);
    // The checkout predates the new base: this is the state that failed with
    // "Invalid symmetric difference expression".
    assert.notEqual(spawnSync("git", ["cat-file", "-e", `${movedBase}^{commit}`], { cwd: checkout }).status, 0);

    const result = runSelector(checkout, movedBase, head);

    assert.equal(result.status, 0, result.stderr);
    // Only the pull request's own change is classified. The commit that moved
    // the base touched src/, and must not turn on the frontend lanes.
    const outputs = selectorOutputs(result.stdout);
    assert.deepEqual(
      { frontend: outputs.frontend, rust: outputs.rust, e2e: outputs.e2e, ios: outputs.ios, docs: outputs.docs },
      { frontend: "false", rust: "false", e2e: "false", ios: "false", docs: "true" },
    );
    assert.equal(outputs.validation_lanes, "[]");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a base the remote cannot supply fails with its own message, not a diff error (#6785)", () => {
  const root = mkdtempSync(path.join(tmpdir(), "ci-paths-missing-base-"));
  try {
    const { checkout, head } = makeMovedBaseFixture(root);
    const absent = "1".repeat(40);

    const result = runSelector(checkout, absent, head);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /cannot fetch the run base 1{40} from origin/);
    assert.doesNotMatch(result.stderr, /symmetric difference/);
    assert.equal(result.stdout, "");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a base already in the checkout is not fetched again", () => {
  const root = mkdtempSync(path.join(tmpdir(), "ci-paths-present-base-"));
  try {
    const { checkout, head } = makeMovedBaseFixture(root);
    const eventBase = git(["rev-parse", "origin/main"], checkout);
    // With no reachable remote, a fetch would fail; a present base needs none.
    git(["remote", "set-url", "origin", path.join(root, "gone.git")], checkout);

    const result = runSelector(checkout, eventBase, head);

    assert.equal(result.status, 0, result.stderr);
    const outputs = selectorOutputs(result.stdout);
    assert.equal(outputs.frontend, "false");
    assert.equal(outputs.docs, "true");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Pull requests run only the Playwright specs they change (#6822).
const specGraph = () => ({
  specs: new Map([
    ["tests/board.spec.ts", new Set(["tests/board.spec.ts", "tests/fixtures/board.ts", "tests/fixtures/shared.ts"])],
    ["tests/chat.spec.ts", new Set(["tests/chat.spec.ts", "tests/fixtures/shared.ts"])],
    ["tests/mobile/sheet.spec.ts", new Set(["tests/mobile/sheet.spec.ts"])],
    ["tests/agentic-enhance.spec.ts", new Set(["tests/agentic-enhance.spec.ts"])],
  ]),
  harness: new Set(["playwright.config.ts", "scripts/ports.mjs", "tests/warmup.setup.ts", "tests/fixtures/soak.ts"]),
});

test("a pull request selects the specs it changes and the specs that import a changed helper", () => {
  const graph = specGraph();
  assert.deepEqual(selectChangedSpecs(["tests/chat.spec.ts", "src/components/chat.tsx"], graph), {
    mode: "specs",
    specs: ["tests/chat.spec.ts"],
    reason: "1 changed spec",
  });
  assert.deepEqual(
    selectChangedSpecs(["tests/fixtures/board.ts"], graph).specs,
    ["tests/board.spec.ts"],
    "a helper edit runs the specs that import it",
  );
  assert.deepEqual(
    selectChangedSpecs(["tests/fixtures/shared.ts", "tests/mobile/sheet.spec.ts"], graph).specs,
    ["tests/board.spec.ts", "tests/chat.spec.ts", "tests/mobile/sheet.spec.ts"],
    "the list is sorted and has no duplicates",
  );
});

test("source-only changes, deleted specs and files no project loads select no browser job", () => {
  const graph = specGraph();
  for (const paths of [
    ["src/components/chat.tsx", "src/styles/chat.css", "docs/x.md"],
    ["tests/removed.spec.ts"],
    ["tests/first-familiar.gate.ts", "tests/qualification/playwright.golden.config.ts", "tests/threads-live-daemon/fixture.ts"],
    ["tests/threads-live-daemon/README.md", "tests/threads-live-daemon/compatibility.json"],
    [],
  ]) {
    assert.deepEqual(selectChangedSpecs(paths, graph), { mode: "none", specs: [], reason: "no spec changed" }, paths.join(" "));
  }
});

test("a change a file list cannot prove falls back to the pull-request suite", () => {
  const graph = specGraph();
  for (const harness of [
    "playwright.config.ts",
    "scripts/ports.mjs",
    "tests/warmup.setup.ts",
    "tests/fixtures/soak.ts",
    "package.json",
    "pnpm-lock.yaml",
    ".github/actions/setup-cave-node/action.yml",
    "scripts/playwright-ci-image.sh",
    "scripts/playwright-ci-image.test.mjs",
    "scripts/install-playwright-ci.sh",
  ]) {
    const selection = selectChangedSpecs([harness, "tests/chat.spec.ts"], graph);
    assert.equal(selection.mode, "suite", harness);
    assert.match(selection.reason, /harness/, harness);
    assert.deepEqual(selection.specs, ["tests/chat.spec.ts"], "the selected specs are still reported");
  }
  // A spec can name an asset by string, which the import graph cannot see.
  const asset = selectChangedSpecs(["tests/fixtures/sample-paper.pdf"], graph);
  assert.equal(asset.mode, "suite");
  assert.match(asset.reason, /asset/);
});

test("more specs than one runner carries, or an unsafe file name, falls back to the suite", () => {
  const many = (count) => {
    const specs = new Map();
    for (let index = 0; index < count; index += 1) {
      const name = `tests/s${String(index).padStart(2, "0")}.spec.ts`;
      specs.set(name, new Set([name, "tests/fixtures/hub.ts"]));
    }
    return { specs, harness: new Set() };
  };
  assert.equal(E2E_SPEC_LIMIT, 20);
  const atLimit = selectChangedSpecs(["tests/fixtures/hub.ts"], many(20));
  assert.equal(atLimit.mode, "specs");
  assert.equal(atLimit.specs.length, 20);
  const over = selectChangedSpecs(["tests/fixtures/hub.ts"], many(21));
  assert.equal(over.mode, "suite");
  assert.match(over.reason, /21 specs/);

  for (const name of ["tests/a b.spec.ts", "tests/$(id).spec.ts", "tests/a;b.spec.ts", "tests/.hidden.spec.ts", "tests/a'b.spec.ts"]) {
    const graph = { specs: new Map([[name, new Set([name])]]), harness: new Set() };
    const unsafe = selectChangedSpecs([name], graph);
    assert.equal(unsafe.mode, "suite", name);
    assert.match(unsafe.reason, /file name/, name);
  }
});

test("Select validation publishes one browser mode for a pull request", () => {
  const closures = { conformance: new Set(), windows: new Set(), canary: new Set() };
  const options = { closures, changedSpecs: true, e2e: specGraph() };

  const none = selectionOutputs(["src/components/chat.tsx", "src/styles/chat.css"], options);
  assert.equal(none.frontend, true);
  assert.equal(none.e2e, false, "a source-only pull request has no browser job");
  assert.equal(none.e2e_mode, "none");
  assert.equal(none.e2e_specs, "[]");
  assert.equal(none.agentic, false);

  const specs = selectionOutputs(["tests/mobile/sheet.spec.ts", "src/components/sheet.tsx"], options);
  assert.equal(specs.e2e, true);
  assert.equal(specs.e2e_mode, "specs");
  assert.equal(specs.e2e_specs, '["tests/mobile/sheet.spec.ts"]');
  assert.equal(specs.e2e_shards, "[1]", "one job carries the changed specs");
  assert.equal(specs.e2e_shard_total, 1);
  // The phone projects stay whole: the file list bounds the run, and
  // tests/mobile has no desktop owner.
  assert.equal(specs.phones, true);
  assert.equal(specs.full, false);
  assert.equal(specs.agentic, false);

  const agentic = selectionOutputs([AGENTIC_SPECS[0]], options);
  assert.equal(agentic.e2e_mode, "specs");
  assert.equal(agentic.agentic, true, "only the agentic job runs the flag-on half of these specs");

  const harness = selectionOutputs(["pnpm-lock.yaml"], options);
  assert.equal(harness.e2e, true);
  assert.equal(harness.e2e_mode, "suite");
  assert.equal(harness.e2e_specs, "[]");
  assert.equal(harness.e2e_shards, "[1,2,3,4]");
  assert.equal(harness.e2e_shard_total, 4);
  assert.equal(harness.phones, false);

  // The suite narrows the phone projects, which would drop a changed phone
  // spec, so a fallback that selected specs keeps the phones whole.
  const fallback = selectionOutputs(["playwright.config.ts", "tests/mobile/sheet.spec.ts"], options);
  assert.equal(fallback.e2e_mode, "suite");
  assert.equal(fallback.e2e_specs, "[]");
  assert.equal(fallback.phones, true);

  for (const everything of [selectionOutputs(["docs/x.md"], { ...options, full: true }), selectionOutputs(null, options)]) {
    assert.equal(everything.e2e, true);
    assert.equal(everything.e2e_mode, "full");
    assert.equal(everything.e2e_specs, "[]");
    assert.equal(everything.e2e_shards, "[1,2,3,4,5,6]");
    assert.equal(everything.phones, true);
    assert.equal(everything.agentic, true);
  }
});

test("without a pull request, the path-based browser selection stays", () => {
  const closures = { conformance: new Set(), windows: new Set(), canary: new Set() };
  const ui = selectionOutputs(["src/components/chat.tsx"], { closures });
  assert.equal(ui.e2e, true);
  assert.equal(ui.e2e_mode, "suite");
  assert.equal(ui.e2e_specs, "[]");
  assert.equal(ui.e2e_shards, "[1,2,3,4]");
  assert.equal(ui.phones, false);
  const docs = selectionOutputs(["docs/x.md"], { closures });
  assert.equal(docs.e2e, false);
  assert.equal(docs.e2e_mode, "none");
});

test("the browser graph is computed from the real tree", () => {
  const graph = e2eGraph();
  assert.ok(graph.specs.size > 100, `expected the Playwright specs, got ${graph.specs.size}`);
  const safe = /^tests\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.spec\.ts$/;
  for (const [spec, closure] of graph.specs) {
    assert.match(spec, safe);
    assert.ok(closure.has(spec));
    for (const file of closure) assert.ok(file.startsWith("tests/"), `${spec} closure stays under tests/: ${file}`);
  }
  assert.ok(graph.specs.has("tests/mobile/settings-picker-title.spec.ts"));
  assert.ok(graph.specs.get("tests/browser-tabs.spec.ts").has("tests/fixtures/first-use.ts"));
  assert.equal([...graph.specs.keys()].some((spec) => /^tests\/(?:qualification|threads-live-daemon)\//.test(spec)), false);
  for (const file of ["playwright.config.ts", "scripts/ports.mjs", "tests/warmup.setup.ts", "scripts/playwright-ci-evidence.mjs", "scripts/start-playwright-production.mjs"]) {
    assert.ok(graph.harness.has(file), `the harness includes ${file}`);
  }
  assert.ok(graph.harness.size < 200, `the harness should be a bounded slice, got ${graph.harness.size}`);
  for (const spec of AGENTIC_SPECS) assert.ok(graph.specs.has(spec), spec);
  // The agentic job names the same files.
  const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.ok(workflow.includes(`playwright-ci-evidence.mjs ${AGENTIC_SPECS.join(" ")} `));
  // The hub fixture reaches more specs than one runner carries.
  assert.equal(selectChangedSpecs(["tests/fixtures/first-use.ts"], graph).mode, "suite");
  assert.deepEqual(selectChangedSpecs(["tests/mobile/settings-picker-title.spec.ts"], graph), {
    mode: "specs",
    specs: ["tests/mobile/settings-picker-title.spec.ts"],
    reason: "1 changed spec",
  });
});
