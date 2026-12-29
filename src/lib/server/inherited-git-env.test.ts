import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { dropInheritedGitEnv } from "./inherited-git-env.ts";
import { repositoryLockKey } from "./repository-lock-key.ts";

test("drops every variable Git ties to one repository", () => {
  // Git's own list, so a newer Git that adds one fails here.
  const names = execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).trim().split("\n");
  assert.ok(names.includes("GIT_DIR"));
  const env = Object.fromEntries(names.map((name) => [name, "inherited"]));
  assert.deepEqual(dropInheritedGitEnv(env).sort(), names.sort());
  assert.deepEqual(env, {});
});

test("drops config overrides and keeps a person's own Git setup", () => {
  const env: Record<string, string | undefined> = {
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: "/elsewhere",
    GIT_CONFIG_KEY_12: "a.b", GIT_CONFIG_VALUE_12: "c", GIT_CONFIG_PARAMETERS: "'core.bare'='true'",
    GIT_CONFIG_GLOBAL: "/home/me/gitconfig", GIT_SSH_COMMAND: "ssh -i key", GIT_AUTHOR_NAME: "Me",
    GIT_EDITOR: "vi", GIT_TERMINAL_PROMPT: "0", PATH: "/usr/bin",
  };
  dropInheritedGitEnv(env);
  assert.deepEqual(Object.keys(env).sort(), [
    "GIT_AUTHOR_NAME", "GIT_CONFIG_GLOBAL", "GIT_EDITOR", "GIT_SSH_COMMAND", "GIT_TERMINAL_PROMPT", "PATH",
  ]);
});

test("Git then reads the project's own repository, not the inherited one", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "cave-git-env-")));
  const before = { ...process.env };
  try {
    dropInheritedGitEnv(process.env);
    const [project, other] = ["project", "other"].map((name) => {
      const folder = path.join(root, name);
      mkdirSync(folder);
      execFileSync("git", ["init", "-q", folder]);
      return folder;
    });
    process.env.GIT_DIR = path.join(other, ".git");
    process.env.GIT_WORK_TREE = other;
    assert.equal(await repositoryLockKey(project, "none"), other, "Git follows the inherited repository");
    dropInheritedGitEnv(process.env);
    assert.equal(await repositoryLockKey(project, "none"), project);
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
    rmSync(root, { recursive: true, force: true });
  }
});

test("the server drops them before it starts anything", () => {
  const source = readFileSync(new URL("../../../server.ts", import.meta.url), "utf8");
  const drop = source.indexOf("\ndropInheritedGitEnv(process.env)");
  assert.ok(drop > 0, "server.ts drops inherited Git settings");
  for (const later of ["= next(", "createServer(", "void warmHarnessSpawnPath", "warmHarnessSpawnPath()"]) {
    const at = source.indexOf(later);
    if (at !== -1) assert.ok(drop < at, `before ${later}`);
  }
});
