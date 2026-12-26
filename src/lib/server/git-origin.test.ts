// @ts-nocheck
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { gitConfigPath, originUrlFromGitConfig, readGitOriginUrl } from "./git-origin.ts";

const CONFIG = `[core]
\trepositoryformatversion = 0
[remote "upstream"]
\turl = https://github.com/someone/else.git
[remote "origin"]
\turl = git@github.com:OpenCoven/grimoire.git
\tfetch = +refs/heads/*:refs/remotes/origin/*
[branch "main"]
\tremote = origin
`;

test("the origin url is read from its own section, not another remote's", () => {
  assert.equal(originUrlFromGitConfig(CONFIG), "git@github.com:OpenCoven/grimoire.git");
  assert.equal(originUrlFromGitConfig('[remote "origin"]\n\turl = "https://github.com/a/b"\n'), "https://github.com/a/b");
  assert.equal(originUrlFromGitConfig('[remote "upstream"]\n\turl = https://github.com/a/b\n'), null);
  assert.equal(originUrlFromGitConfig("# url = nope\n"), null);
});

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "git-origin-"));
}

test("a plain repository's config, and a linked worktree's shared one, are both found", () => {
  const repo = tmp();
  try {
    fs.mkdirSync(path.join(repo, ".git", "worktrees", "feature"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".git", "config"), CONFIG);
    assert.equal(readGitOriginUrl(repo), "git@github.com:OpenCoven/grimoire.git");

    // A linked worktree: `.git` is a file pointing at the worktree's gitdir,
    // whose commondir leads back to the shared config.
    const worktree = path.join(repo, "wt");
    fs.mkdirSync(worktree);
    const gitdir = path.join(repo, ".git", "worktrees", "feature");
    fs.writeFileSync(path.join(worktree, ".git"), `gitdir: ${gitdir}\n`);
    fs.writeFileSync(path.join(gitdir, "commondir"), "../..\n");
    assert.equal(gitConfigPath(worktree), path.join(repo, ".git", "config"));
    assert.equal(readGitOriginUrl(worktree), "git@github.com:OpenCoven/grimoire.git");
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("a folder that isn't a repository, or has no origin, answers null", () => {
  const plain = tmp();
  try {
    assert.equal(readGitOriginUrl(plain), null);
    fs.mkdirSync(path.join(plain, ".git"));
    fs.writeFileSync(path.join(plain, ".git", "config"), "[core]\n\tbare = false\n");
    assert.equal(readGitOriginUrl(plain), null);
  } finally {
    fs.rmSync(plain, { recursive: true, force: true });
  }
});
