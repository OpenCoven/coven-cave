#!/usr/bin/env node
// Auto-lock worktrees that hold work a removal would destroy.
//
// `git worktree lock` is the only mechanism that survives an actor outside
// Claude Code. `scripts/worktree-guard.mjs` blocks destructive Bash *from a
// Claude session*; it never sees GitHub Desktop, which on 2026-08-03 executed
// 18 `git worktree remove` calls (8 with a single `--force`) and 114 direct
// pushes to `main`. Git refuses to remove a locked worktree unless `--force`
// is given TWICE — Desktop has never escalated past one — so a lock defeats
// every removal actually observed.
//
// Locking by hand is a snapshot: a worktree created a minute later is
// unprotected. This runs as a PreToolUse hook so protection re-applies on its
// own as worktrees appear.
//
// Deliberately does NOT lock clean, fully-pushed worktrees. Removing one of
// those loses nothing (the branch and its commits outlive the worktree), and
// locking it would only force an unlock during routine cleanup. Same
// philosophy as the guard, which lets clean+pushed cleanup pass silently.
//
// A lock is re-evaluated on later passes and RELEASED once the risk it names no
// longer holds — the tree is clean and its head is retained on a remote branch
// or a remote tag. Without that, a lock taken while work was genuinely at risk
// outlived the risk and permanently blocked automated retirement: the nightly
// sweep failed with `retirement-blocked` on units that were in fact safe,
// registered worktrees climbed 14 -> 55, and both budgets blew, which blocks
// worktree creation for every session (cave-a245b). Only this hook's own locks
// are released; see `isAutoLock`.
//
// Advisory only: this never blocks a tool call and always exits 0.

import { execFileSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { appendBoundedLine } from "./bounded-log.mjs";
import { isDirectRun as isDirectRunOf } from "./direct-run.mjs";

const THROTTLE_MS = 60_000;
const REASON_PREFIX = "auto-locked";

function projectRoot() {
  return process.env.CLAUDE_PROJECT_DIR || process.cwd();
}

function git(args, cwd) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 10_000,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  });
}

// `git worktree list --porcelain` emits blank-line-separated records. Only the
// `worktree` line is guaranteed; `locked` appears with or without a reason.
export function parseWorktrees(porcelain) {
  const records = [];
  let current = null;
  for (const rawLine of porcelain.split("\n")) {
    const line = rawLine.trimEnd();
    if (line.startsWith("worktree ")) {
      current = { path: line.slice("worktree ".length), locked: false, bare: false, lockReason: "" };
      records.push(current);
      continue;
    }
    if (!current) continue;
    if (line === "locked" || line.startsWith("locked ")) {
      current.locked = true;
      current.lockReason = line === "locked" ? "" : line.slice("locked ".length);
    }
    if (line === "bare") current.bare = true;
  }
  return records;
}

// At risk = a removal would destroy something unrecoverable.
//   dirty            → uncommitted edits exist nowhere else
//   commits off-remote → committed but on no remote branch, remote tag, or
//                        pull-request head
//
// `rev-list HEAD --not --remotes` alone is NOT the test the guard applies, and
// the comment that claimed it was is how this hook came to fight the
// documented retirement route (cave-qbr34). `--remotes` is refs/remotes/*,
// which is remote-tracking BRANCHES; git keeps no remote-tracking refs for tags
// at all. So a branch retired the recommended way — archived as a pushed tag,
// then deleted — read as unretained, was re-locked on the next tool call, and
// could never be removed. Two `beads:worktrees:apply` runs were defeated by
// exactly this, and WT_AUTOLOCK_DISABLE=1 does not help: the hook fires per
// tool call, so a unit unlocked in one call is re-locked before the next.
//
// The missing half is `remoteRetainedCommits`, which asks the remote what tags
// and pull-request heads it actually has — the same helper `worktree-retention-push.mjs` already uses for
// this exact blind spot (cave-nw3hq, where it re-created twelve branches it had
// just been asked to retire). Note what is deliberately NOT used: `--tags`
// would count LOCAL tags, and a local-only tag is not retention — it dies with
// the checkout, which is the hole the guard exists to close.
export function riskOf(worktreePath, remoteRetained = () => false) {
  const verdict = evaluateRisk(worktreePath, remoteRetained);
  if (verdict.status !== "at-risk") return null;
  return { dirty: verdict.dirty, unpushed: verdict.unpushed };
}

// The same measurement as `riskOf`, but it distinguishes the two cases `riskOf`
// deliberately flattens into `null`.
//
// For LOCKING, "no risk" and "unreadable" are interchangeable — both mean don't
// lock, and neither can destroy anything. For RELEASING they are opposites: a
// tree we cannot read must stay locked, because "I could not measure this" is
// not evidence the work is safe. Collapsing them would turn a git hiccup, a
// half-created worktree, or a dead registration into the one verdict that
// permits destruction — the exact inversion the tag blind spot caused in
// cave-qbr34. So the release path consumes this, and only `clear` unlocks.
export function evaluateRisk(worktreePath, remoteRetained = () => false) {
  let dirty = 0;
  let unpushed = 0;
  try {
    dirty = git(["status", "--porcelain"], worktreePath).split("\n").filter(Boolean).length;
  } catch {
    return { status: "unreadable" }; // mid-creation, or a dead registration
  }
  try {
    unpushed = Number(
      git(["rev-list", "--count", "HEAD", "--not", "--remotes"], worktreePath).trim(),
    );
    if (!Number.isFinite(unpushed)) unpushed = 0;
  } catch {
    unpushed = 0; // detached/unborn HEAD — dirtiness alone decides
  }
  // Only asked once the branch test already says "unretained", so a pass with
  // nothing at risk stays offline. An unreachable remote leaves `unpushed`
  // standing and the tree locked: a lock is reversible, while treating an
  // unanswerable question as "retained" hands out the one verdict that permits
  // destruction.
  if (unpushed > 0 && remoteRetained(worktreePath)) unpushed = 0;
  if (dirty === 0 && unpushed === 0) return { status: "clear" };
  return { status: "at-risk", dirty, unpushed };
}

// Did THIS hook take the lock? Only its own locks may be released.
//
// A lock reason is a point-in-time claim, and nothing re-evaluated it: a tree
// locked while genuinely at risk stayed locked after the retention-push hook
// pushed its branch or tag, and `beads:worktrees:apply` then failed with
// `retirement-blocked` on a unit that was in fact safe. Registered worktrees
// climbed 14 -> 55 that way and both budgets blew, which blocks worktree
// creation for every session (cave-a245b).
//
// The prefix test is the whole safety boundary. A human — or another tool —
// who locks a tree is making a claim this hook cannot evaluate ("active
// cave-1c8zf PR completion" says nothing about dirtiness), so those locks are
// never touched, only reported. `git worktree list --porcelain` C-quotes a
// reason containing anything unusual, and ours always does (an em dash), so the
// opening quote is stripped before the prefix is compared.
export function isAutoLock(reason) {
  if (typeof reason !== "string") return false;
  const unquoted = reason.trim().replace(/^"/, "");
  return unquoted.startsWith(REASON_PREFIX);
}

// Commit oids the REMOTE holds under a tag or a pull-request head, HEAD
// included when one points at it. `ls-remote` prints both the tag object and
// its peeled `^{}` commit on separate lines; collecting every oid covers
// annotated and lightweight tags without having to tell them apart.
// `refs/pull/<n>/head` is GitHub's fixed copy of a PR's exact head, which the
// strict guard accepts as retention, so a squash-merged head whose branch
// GitHub auto-deleted is not locked as at risk (#5818).
//
// Deliberately duplicated from `worktree-retention-push.mjs` rather than
// imported. Every hook in this directory loads standalone — none imports a
// sibling — and the symlink test copies THIS FILE ALONE into a temp directory
// to prove the hook still fires. An unresolvable import would throw at load,
// and a guard that silently never runs is the worst outcome available here
// (see the isDirectRun comment below). Keep the two in step by hand; both name
// each other.
export function remoteRetainedCommits(worktreePath) {
  try {
    const output = git(["ls-remote", "origin", "refs/tags/*", "refs/pull/*/head"], worktreePath);
    const oids = new Set();
    for (const line of output.split("\n")) {
      const oid = line.slice(0, 40);
      if (/^[0-9a-f]{40}$/.test(oid)) oids.add(oid);
    }
    return oids;
  } catch {
    return null; // offline or no remote — the caller keeps the tree locked
  }
}

export function headShaOf(worktreePath) {
  try {
    return git(["rev-parse", "HEAD"], worktreePath).trim() || null;
  } catch {
    return null;
  }
}

export function reasonFor({ dirty, unpushed }, today) {
  const parts = [];
  if (dirty > 0) parts.push(`${dirty} uncommitted path${dirty === 1 ? "" : "s"}`);
  if (unpushed > 0) parts.push(`${unpushed} commit${unpushed === 1 ? "" : "s"} not on any remote`);
  return (
    `${REASON_PREFIX} ${today}: ${parts.join(", ")} — a removal would lose this. ` +
    `Unlock when you are done: git worktree unlock <path>`
  );
}

function throttled(root) {
  const stamp = path.join(root, ".claude", "worktree-autolock.stamp");
  try {
    if (Date.now() - statSync(stamp).mtimeMs < THROTTLE_MS) return true;
  } catch {
    // no stamp yet — run
  }
  try {
    mkdirSync(path.dirname(stamp), { recursive: true });
    writeFileSync(stamp, String(Date.now()));
  } catch {
    // best effort; a missing stamp only costs an extra pass
  }
  return false;
}

function record(root, entry) {
  try {
    appendBoundedLine(
      path.join(root, ".claude", "worktree-autolock.log"),
      JSON.stringify({ at: new Date().toISOString(), ...entry }),
      { maxBytes: 512 * 1024, retainBytes: 256 * 1024 },
    );
  } catch {
    // logging must never break a tool call
  }
}

function main() {
  const root = projectRoot();
  if (process.env.WT_AUTOLOCK_DISABLE === "1") return;
  if (throttled(root)) return;

  let worktrees;
  try {
    worktrees = parseWorktrees(git(["worktree", "list", "--porcelain"], root));
  } catch {
    return; // not a git repo, or git unavailable — nothing to do
  }

  // Resolved lazily and at most once per pass, matching the retention-push
  // hook: only a worktree the branch test already calls unretained needs it, so
  // a pass where everything is pushed never touches the network.
  let retainedCommits;
  const remoteRetained = (worktreePath) => {
    if (retainedCommits === undefined) retainedCommits = remoteRetainedCommits(root);
    if (!retainedCommits || retainedCommits.size === 0) return false;
    const head = headShaOf(worktreePath);
    return head !== null && retainedCommits.has(head);
  };

  // The first record is the main working tree; git refuses to lock it.
  for (const wt of worktrees.slice(1)) {
    if (wt.bare) continue;
    const today = new Date().toISOString().slice(0, 10);

    if (wt.locked) {
      // Someone else's claim — this hook cannot evaluate it, so it stands.
      if (!isAutoLock(wt.lockReason)) continue;
      const verdict = evaluateRisk(wt.path, remoteRetained);
      // Anything but a positive all-clear keeps the lock: still at risk, or
      // unreadable and therefore unproven.
      if (verdict.status !== "clear") continue;
      try {
        git(["worktree", "unlock", wt.path], root);
        record(root, { verdict: "released", worktree: wt.path, was: wt.lockReason });
      } catch (error) {
        record(root, {
          verdict: "release-failed",
          worktree: wt.path,
          error: String(error?.message ?? error),
        });
      }
      continue;
    }

    const risk = riskOf(wt.path, remoteRetained);
    if (!risk) continue;
    try {
      git(["worktree", "lock", "--reason", reasonFor(risk, today), wt.path], root);
      record(root, { verdict: "locked", worktree: wt.path, ...risk });
    } catch (error) {
      record(root, { verdict: "lock-failed", worktree: wt.path, error: String(error?.message ?? error) });
    }
  }
}

// "Am I being run directly?" — see scripts/direct-run.mjs for the three ways
// the naive URL-string comparison goes wrong. Getting this wrong here makes the
// hook silently never run, which is the worst outcome for a guard: worktrees
// would look protected while nothing locked them.
function isDirectRun() {
  return isDirectRunOf(import.meta.url);
}

// Importable for tests; only acts when run as the hook itself. The hook's JSON
// payload on stdin is deliberately left unread — nothing here depends on which
// Bash command triggered it, and reading stdin on import would block a test
// attached to a TTY.
if (isDirectRun()) {
  try {
    main();
  } catch {
    // advisory hook: never fail the tool call
  }
  process.exit(0);
}
