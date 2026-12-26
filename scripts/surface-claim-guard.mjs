#!/usr/bin/env node
/**
 * surface-claim-guard.mjs — PreToolUse hook that operationalizes the
 * surface-claim coordination protocol (docs/multi-session-coordination.md §1).
 *
 * The protocol says sessions *should* record what surfaces they're touching in
 * `.claude/claims.json` and check for collisions before editing — but nothing
 * enforced it, so in practice nobody did (a 12-day-stale claim and clobbered
 * edits across 7 concurrent sessions is what prompted this). This hook makes the
 * protocol automatic and zero-discipline:
 *
 *   • SessionEnd releases only the exiting session’s entry.
 *   • On every Edit/Write/NotebookEdit in the primary or a linked checkout, it
 *     records this session's claim on the target file (keyed by session id).
 *   • If another live (non-expired) session already claimed that same file, it
 *     surfaces a collision warning to the user AND the model — so the second
 *     session can coordinate or move to a worktree instead of silently
 *     clobbering the first session's work.
 *
 * It is ADVISORY ONLY. It never blocks or fails a tool: on any error, or for any
 * path it doesn't care about, it exits 0 silently.
 *
 * Edits inside `.worktrees/` are CANONICALISED, not skipped (cave-ahc91). They
 * used to be skipped on the reasoning that worktrees are isolated and diverge
 * visibly at PR/merge time — but the convention mandates a worktree per
 * concurrent session, so that made every session this hook exists to coordinate
 * invisible to it, and PR/merge only catches conflicting edits, never duplicated
 * work. A file is one surface no matter which worktree it is edited from, and
 * the ledger lives in the primary checkout so every session shares one view.
 *
 * Hook wiring lives in .claude/settings.json (PreToolUse, matcher
 * Edit|Write|NotebookEdit, plus SessionEnd for owner release). claims.json stays gitignored — never committed.
 */

import { lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

/** Claims older than this (no edit activity) are treated as dead and pruned. */
const TTL_MS = 2 * 60 * 60 * 1000; // 2 hours — matches the protocol doc.
/** Cap stored surfaces per session so the file can't grow without bound. */
const MAX_SURFACES = 60;

/** Read all of stdin. Returns "" if nothing arrives promptly. */
function readStdin() {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

/** Exit 0 silently — the only non-warning exit path. NEVER throw past here. */
function done(output) {
  if (output) process.stdout.write(JSON.stringify(output));
  process.exit(0);
}

function shortId(id) {
  return typeof id === "string" && id.length > 8 ? id.slice(0, 8) : id || "unknown";
}

function relAge(ms, now) {
  const mins = Math.max(0, Math.round((now - ms) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  return `${hrs}h ago`;
}

// Atomic replacement alone cannot prevent two writers reading the same snapshot.
// Never steal a lock, even if the previous process appears to have exited.
function acquire(lock) {
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      mkdirSync(lock, { mode: 0o700 });
      return true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      Atomics.wait(wait, 0, 0, 10);
    }
  }
  return false;
}

function validEntry(entry) {
  const timestamp = entry?.updated ?? entry?.started;
  return typeof timestamp === "string" && Number.isFinite(Date.parse(timestamp)) &&
    Array.isArray(entry.surfaces) &&
    entry.surfaces.every((surface) => typeof surface === "string");
}

function updateClaims(repoRoot, exiting, mutate) {
  if (!lstatSync(repoRoot).isDirectory()) return;
  const dir = path.join(repoRoot, ".claude");
  if (!exiting) mkdirSync(dir, { recursive: true });
  if (!lstatSync(dir).isDirectory()) return;
  const lock = path.join(dir, ".claims.lock");
  if (!acquire(lock)) return;
  try {
    const file = path.join(dir, "claims.json");
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) return;
    if (!stat && exiting) return;
    const claims = stat ? JSON.parse(readFileSync(file, "utf8")) : {};
    if (!claims || typeof claims !== "object" || Array.isArray(claims)) return;
    if (!Object.entries(claims).every(([id, entry]) => id.startsWith("_") ? typeof entry === "string" : validEntry(entry))) return;
    if (!mutate(claims)) return;

    const tmp = path.join(dir, ".claims." + randomBytes(12).toString("hex") + ".tmp");
    writeFileSync(tmp, JSON.stringify(claims, null, 2), { flag: "wx", mode: 0o600 });
    try {
      renameSync(tmp, file);
    } catch (error) {
      unlinkSync(tmp);
      throw error;
    }
  } finally {
    rmdirSync(lock);
  }
}

function main() {
  let input;
  try {
    input = JSON.parse(readStdin());
  } catch {
    return done(); // No/garbled payload → nothing to do.
  }
  if (!input || typeof input !== "object") return done();

  const sessionId = input.session_id;
  if (typeof sessionId !== "string" || !sessionId.trim() || sessionId !== sessionId.trim() ||
      sessionId === "unknown" || sessionId.startsWith("_") || Object.hasOwn(Object.prototype, sessionId)) return done();

  const projectRoot = process.env.CLAUDE_PROJECT_DIR || input.cwd;
  if (typeof projectRoot !== "string" || !path.isAbsolute(projectRoot)) return done();
  const project = path.resolve(projectRoot);
  const parent = path.dirname(project);
  const repoRoot = path.basename(parent) === ".worktrees" ? path.dirname(parent) : project;
  if (!repoRoot || repoRoot === path.parse(repoRoot).root) return done();

  if (process.argv[2] === "--session-end") {
    if (input.hook_event_name !== "SessionEnd" || !process.env.CLAUDE_PROJECT_DIR) return done();
    updateClaims(repoRoot, true, (claims) => {
      if (!Object.hasOwn(claims, sessionId)) return false;
      delete claims[sessionId];
      return true;
    });
    return done();
  }
  if (input.hook_event_name && input.hook_event_name !== "PreToolUse") return done();

  const toolInput = input.tool_input && typeof input.tool_input === "object" ? input.tool_input : {};
  const rawTarget =
    (typeof toolInput.file_path === "string" && toolInput.file_path) ||
    (typeof toolInput.notebook_path === "string" && toolInput.notebook_path) ||
    "";
  if (!rawTarget) return done();

  const absTarget = path.resolve(projectRoot, rawTarget);

  // Worktree edits are canonicalised, not skipped (cave-ahc91).
  //
  // This used to `return done()` on any path containing `.worktrees`, on the
  // reasoning that worktrees are already isolated and divergence surfaces at
  // PR/merge time. But CLAUDE.md mandates a worktree per concurrent session, so
  // that skip made every session the guard exists to coordinate invisible to it:
  // observed 2026-08-09 with 5 live sessions and 14 worktrees, claims.json held
  // one session, three days stale. And PR/merge only catches CONFLICTING edits —
  // it never surfaces duplicated work, which is the costlier failure.
  //
  // Isolation protects the filesystem, not the reasoning. Two sessions editing
  // the same file in different worktrees are still duplicating effort, so both
  // map to one canonical surface: the path relative to the repository, with any
  // `.worktrees/<unit>/` prefix stripped.
  const relative = path.relative(repoRoot, absTarget);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return done();
  const segments = relative.split(path.sep);
  const worktreeUnit = segments[0] === ".worktrees" ? segments[1] : null;
  const relPath = worktreeUnit ? segments.slice(2).join(path.sep) : relative;
  // Outside the project, or coordination plumbing itself — don't track.
  if (!relPath || relPath.startsWith("..") || relPath.startsWith(".claude" + path.sep) || relPath.startsWith("node_modules" + path.sep)) {
    return done();
  }
  const surface = relPath.split(path.sep).join("/");

  const collisions = [];
  updateClaims(repoRoot, false, (claims) => {
    const now = Date.now();
    const isMeta = (k) => k.startsWith("_");
    const liveAt = (entry) => Date.parse(entry.updated ?? entry.started);
    for (const key of Object.keys(claims)) {
      if (isMeta(key)) continue;
      if (now - liveAt(claims[key]) > TTL_MS) delete claims[key];
    }

    // ── Collision check (other live sessions claiming this exact surface) ─────────
    for (const [key, entry] of Object.entries(claims)) {
      if (isMeta(key) || key === sessionId) continue;
      if (entry.surfaces.includes(surface)) {
        collisions.push({
          session: shortId(key),
          age: relAge(liveAt(entry), now),
          intent: entry?.intent,
          worktree: typeof entry?.worktree === "string" ? entry.worktree : null,
        });
      }
    }

    // ── Record / refresh this session's claim ─────────────────────────────────────
    const mine = claims[sessionId];
    const surfaces = mine?.surfaces ?? [];
    if (!surfaces.includes(surface)) surfaces.push(surface);
    claims[sessionId] = {
      started: mine?.started || new Date(now).toISOString(),
      updated: new Date(now).toISOString(),
      surfaces: surfaces.slice(-MAX_SURFACES),
      ...(worktreeUnit ? { worktree: worktreeUnit } : {}),
      ...(mine?.intent ? { intent: mine.intent } : {}),
    };
    claims._protocol =
      "Surface-claim coordination (docs/multi-session-coordination.md §1), auto-maintained by scripts/surface-claim-guard.mjs. Gitignored — never committed. Entries expire after ~2h of inactivity.";
    claims._updated = new Date(now).toISOString();
    return true;
  });

  if (collisions.length === 0) return done(); // Silent in the common case.

  const lines = collisions.map(
    (c) =>
      `  • session ${c.session} claimed it ${c.age}` +
      `${c.worktree ? ` in worktree ${c.worktree}` : " on the primary checkout"}` +
      `${c.intent ? ` (intent: ${c.intent})` : ""}`,
  );
  const msg =
    `⚠️ Multi-session collision on \`${surface}\`:\n${lines.join("\n")}\n` +
    `Another Claude session may be editing this file. Surfaces are canonical, so this ` +
    `collides even across separate worktrees — being isolated on disk does not stop two ` +
    `sessions duplicating the same reasoning. Before continuing, confirm you won't clobber ` +
    `or duplicate its work; coordinate with the user.`;

  return done({
    systemMessage: msg,
    hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: msg },
  });
}

try {
  main();
} catch {
  done(); // Absolute backstop: never fail the tool.
}
