// Collect every release journey first so Playwright builds one production
// server and runs shared project prerequisites once. Its normal fixture
// configuration still owns the test workspace, server lifetime and cleanup.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const playwright = createRequire(import.meta.url).resolve("@playwright/test/cli");
const desktopAndPhone = ["desktop", "iphone-13"];
const groups = [
  {
    projects: [...desktopAndPhone, "tablet"],
    files: ["tests/main-chat-handoff.spec.ts"],
    grep: "@canonical-chat-handoff",
  },
  {
    projects: ["desktop"],
    files: ["tests/main-chat-handoff.spec.ts", "tests/workflow-builder-studio.spec.ts"],
    grep: "Open in new window restores|primed main Chat requests|Thread Signal Fix in Build|reopening a workflow restores|superseded source lookup",
  },
  {
    projects: ["desktop", "shared-overlay-iphone"],
    files: [
      "tests/chat-activity-acceptance.spec.ts",
      "tests/chat-sidebar-nav.spec.ts",
      "tests/mobile/code-rail-sheet.spec.ts",
    ],
    grep: "reasoning toggle during streaming|sheet closes from its own header|backdrop closes it|pending broadcast",
  },
  {
    projects: ["desktop", "canonical-terminal-iphone"],
    files: ["tests/code-desk.spec.ts"],
    grep: "@canonical-terminal",
  },
  {
    projects: desktopAndPhone,
    files: ["tests/weaves-controls.spec.ts"],
  },
  {
    projects: desktopAndPhone,
    files: [
      "tests/canvas-viewport.spec.ts",
      "tests/marketplace-logos.spec.ts",
      "tests/canonical-ui-consumer.spec.ts",
      "tests/marketplace-skill-builder.spec.ts",
      "tests/chat-first-workspace.spec.ts",
      "tests/canonical-role-controls.spec.ts",
      "tests/canonical-switch.spec.ts",
      "tests/canonical-file-picker.spec.ts",
      "tests/board-github-identity.spec.ts",
      "tests/x-publish-recovery.spec.ts",
      "tests/nav-history-scope.spec.ts",
      "tests/first-use-journey.spec.ts",
      "tests/marketplace-knowledge-pack.spec.ts",
    ],
  },
  {
    projects: ["desktop", "canonical-dialog-iphone"],
    grep: "@canonical-dialog",
  },
  {
    projects: desktopAndPhone,
    files: [
      "tests/familiar-heal-cards.spec.ts",
      "tests/report-refresh.spec.ts",
    ],
  },
  { projects: ["desktop"], files: ["tests/workspace-half-split.spec.ts"], grep: "@canonical-split" },
  {
    projects: ["desktop", "canonical-search-iphone"],
    grep: "@canonical-search",
  },
  {
    projects: ["desktop", "composer-options-iphone"],
    grep: "@composer-options|@chat-feedback|@composer-submit|@canonical-review",
  },
  {
    projects: ["desktop", "canonical-files-iphone"],
    files: ["tests/familiar-studio-destinations.spec.ts"],
    grep: "@canonical-file-picker",
  },
  {
    projects: ["desktop", "canonical-checkbox-iphone"],
    grep: "@canonical-checkbox",
  },
];

function runPlaywright(args, collect = false) {
  return execFileSync(process.execPath, [playwright, "test", ...args], {
    env: { ...process.env, CI: "1", ...(collect ? { FORCE_COLOR: "0", TMPDIR: directory, TMP: directory, TEMP: directory } : {}) },
    encoding: "utf8",
    stdio: collect ? ["ignore", "pipe", "inherit"] : "inherit",
  });
}

const directory = mkdtempSync(join(tmpdir(), "cave-ui-release-tests-"));
try {
  const tests = new Set();
  for (const { projects, files = [], grep } of groups) {
    const args = [...files, ...projects.map(name => "--project=" + name)];
    if (grep) args.push("--grep", grep);
    const listing = runPlaywright([...args, "--list", "--reporter=list"], true);
    const entries = listing.split("\n").map(line => line.trim()).filter(line => /^\[[^\]]+\] › /.test(line));
    if (!entries.length) throw new Error("No release tests matched " + args.join(" "));
    for (const entry of entries) tests.add(entry);
  }

  const list = join(directory, "tests.txt");
  writeFileSync(list, [...tests].sort().join("\n") + "\n");
  console.log(`Selected ${tests.size} unique browser tests across ${groups.length} release groups.`);
  runPlaywright(["--test-list", list, ...process.argv.slice(2)]);
} finally {
  rmSync(directory, { recursive: true, force: true });
}
