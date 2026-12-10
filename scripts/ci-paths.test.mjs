import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { classifyCiPaths } from "./ci-paths.mjs";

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
  assert.match(
    frontendValidation,
    /^          - name: protocol conformance\n            command: test:conformance$/m,
  );
});

test("PR checks cannot silently skip suites after an earlier failure (cave-t8p1a)", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  const prChecks = workflow.match(/^  pr-checks:\n[\s\S]*?(?=^  [a-z][a-z-]+:\n)/m)?.[0];
  assert.ok(prChecks, "CI must retain the PR checks job");
  for (const suite of ["app-suite", "api-suite", "mobile-suite"]) {
    assert.match(
      prChecks,
      new RegExp(`^      - id: ${suite}\n        name: [^\n]+\n        if: success\\(\\) \\|\\| failure\\(\\)\n        run: `, "m"),
      `${suite} must run unless the job was cancelled, so an earlier failure cannot skip it`,
    );
  }
  assert.match(
    prChecks,
    /- Suites: app=\$APP_OUTCOME api=\$API_OUTCOME mobile=\$MOBILE_OUTCOME/,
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
    assert.equal(
      result.stdout,
      "frontend=false\nrust=false\ne2e=false\nios=false\ndocs=true\n",
    );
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
    assert.match(result.stdout, /^frontend=false\n/);
    assert.match(result.stdout, /docs=true\n$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
