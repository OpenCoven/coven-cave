import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, realpathSync } from "node:fs";
import path from "node:path";
import * as localGate from "../local-maintenance-gate.mjs";
import { git, inventory, oneLine, refuse } from "./git.mjs";
import { createGithub, validateIssueEvidence } from "./github.mjs";
import { historicalRemoval } from "./history.mjs";
import { digestEvidence } from "./evidence.mjs";

const MARKER = "<!-- cave-lifecycle:v1 -->";

function ownerEvidence(github, options, phase = "start") {
  const actor = github.actor();
  if (actor.login !== options.owner || !["write", "maintain", "admin"].includes(actor.permission)) refuse("owner-mismatch", "Connected account does not match the requested owner.");
  const evidence = validateIssueEvidence(github.issue(options.issue), options.issue, github.repository);
  const blocks = [...evidence.issue.body.matchAll(/<!-- cave-work:v1:start -->\n([\s\S]*?)\n<!-- cave-work:v1:end -->/g)];
  if (blocks.length !== 1 || (evidence.issue.body.match(/<!-- cave-work:v1:start -->/g)?.length ?? 0) !== 1 || (evidence.issue.body.match(/<!-- cave-work:v1:end -->/g)?.length ?? 0) !== 1) refuse("issue-work-block-ambiguous", "Issue canonical work block is missing or ambiguous.");
  if (phase === "start" && evidence.issue.state !== "open") refuse("issue-not-startable", "A current owned issue work block is required; allocation also requires an open issue.");
  const work = Object.create(null);
  for (const line of blocks[0][1].split("\n")) {
    const entry = line.match(/^([a-z][a-z-]*): (.*)$/);
    if (!entry || Object.hasOwn(work, entry[1])) refuse("issue-work-block-ambiguous", "Issue canonical work block contains malformed or duplicate fields.");
    work[entry[1]] = entry[2];
  }
  const ownerLine = `owner: ${work.owner}`;
  if (ownerLine !== `owner: Codex thread ${options.session}` && ownerLine !== `owner: ${options.owner} / ${options.session}`) {
    refuse("session-owner-mismatch", "Issue owner/session does not match this execution.", "Record the authorized acting session in the issue work block; preserve the existing owner until that disposition is explicit.");
  }
  const state = `state: ${work.state}`;
  const permittedStates = phase === "retained" ? ["ready", "in-progress", "in-review", "blocked", "needs-owner", "needs-device", "parked"] : phase === "ready" ? ["ready", "in-progress", "in-review"] : ["ready", "in-progress"];
  if (!permittedStates.some(value => state === `state: ${value}`)) refuse("issue-blocked", "The issue is not ready for this execution.");
  const dependency = `blocked-by: ${work["blocked-by"]}`;
  if (phase !== "retained" && dependency !== "blocked-by: —") refuse("issue-dependencies-unresolved", "The issue has unresolved or unknown dependencies.");
  const unit = work.unit;
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const scopedUnit = new RegExp(`^${escape(options.branch)}(?: @ \\.worktrees/${escape(options.path)})?(?: · PR #[1-9][0-9]*)?$`);
  if (unit !== "—" && !scopedUnit.test(unit ?? "")) refuse("issue-unit-scope-mismatch", "Issue unit scope does not match this exact branch/path.");
  return { ...evidence, work };
}

export function validateOptions(options) {
  if (!Number.isSafeInteger(options.issue) || options.issue <= 0 ||
      !/^[\w.-]{1,100}$/.test(options.owner ?? "") || !/^[\w.-]{1,160}$/.test(options.session ?? "") ||
      !/^[\w.-]{1,120}$/.test(options.path ?? "") || [".", ".."].includes(options.path) ||
      typeof options.branch !== "string" || !options.branch.includes(`issue-${options.issue}`)) {
    refuse("invalid-unit-options", "Issue, owner, session, issue-based branch and a single worktree slug are required.");
  }
}

function unitFile(state, target) {
  const dir = path.join(state.commonDir, "coven-lifecycle", "units");
  for (const part of [path.dirname(dir), dir]) {
    if (existsSync(part) && (lstatSync(part).isSymbolicLink() || !lstatSync(part).isDirectory())) refuse("unsafe-unit-storage", "Lifecycle storage is not a regular directory.");
    mkdirSync(part, { recursive: true, mode: 0o700 });
  }
  const name = createHash("sha256").update(target).digest("hex");
  const file = path.join(dir, `${name}.json`);
  if (existsSync(file) && (!lstatSync(file).isFile() || lstatSync(file).isSymbolicLink())) refuse("unsafe-unit-receipt", "Unit receipt is not a regular file.");
  return file;
}

function save(file, record, create = false) {
  const body = `${JSON.stringify(record)}\n`;
  if (create) writeFileSync(file, body, { flag: "wx", mode: 0o600 });
  else {
    const temp = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temp, body, { flag: "wx", mode: 0o600 });
    renameSync(temp, file);
  }
}

function readUnit(file) {
  if (!existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, "utf8")); }
  catch { refuse("unit-receipt-malformed", "Existing unit receipt cannot be read; preserve the unit."); }
}

function verifyRetired(root, record, repository, { historicalOnly = false } = {}) {
  if (record?.phase !== "retired" || record.repository !== repository || !record.retirement?.manifest) refuse("retired-unit-unverified", "Retired allocation has no verified transaction history.");
  const history = historicalRemoval(root, record.retirement.manifest, record.retirement.index, { complete: true, currentAbsence: !historicalOnly });
  if (history.candidate.path !== record.path || history.candidate.branch !== record.branch || history.journal !== record.retirement.journal || record.retirement.manifest.repository !== repository) refuse("retired-unit-unverified", "Retirement history does not match the allocation generation.");
  return history;
}

function archiveRetired(file, record) {
  const dir = path.join(path.dirname(file), "history");
  try { mkdirSync(dir, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
  const info = lstatSync(dir);
  if (!info.isDirectory() || realpathSync(dir) !== dir || info.mode & 0o077) refuse("unsafe-unit-history", "Allocation history directory is unsafe.");
  const archive = path.join(dir, `${path.basename(file, ".json")}-${record.retirement.manifest.digest}.json`);
  if (existsSync(archive)) {
    if (!lstatSync(archive).isFile() || lstatSync(archive).isSymbolicLink() || digestEvidence(readUnit(archive)) !== digestEvidence(record)) refuse("unit-history-drift", "Retired allocation history changed; preserve it.");
  } else save(archive, record, true);
  return archive;
}

export function recordUnitRetirement(root, candidate, manifest, index) {
  const state = inventory(root), file = unitFile(state, candidate.path), record = readUnit(file);
  if (!record) return; // Legacy units have their issue and batch journal receipts.
  const history = historicalRemoval(root, manifest, index, { complete: true });
  if (history.candidate.path !== candidate.path || history.candidate.branch !== candidate.branch || history.candidate.head !== candidate.head || record.repository !== manifest.repository || record.path !== candidate.path || record.branch !== candidate.branch || !["verified", "retired"].includes(record.phase)) refuse("retirement-receipt-conflict", "The allocation generation does not match verified retirement.");
  if (record.phase === "retired") {
    verifyRetired(root, record, manifest.repository);
    return;
  }
  save(file, { ...record, phase: "retired", retirement: { manifest, index, journal: history.journal, completedAt: new Date().toISOString() } });
}

function sameUnit(record, options, target, repository) {
  return record?.schemaVersion === 1 && record.repository === repository && record.issue === options.issue &&
    record.owner === options.owner && record.session === options.session && record.path === target && record.branch === options.branch;
}

function receiptExists(evidence, record) {
  return evidence.comments.some(comment => comment.id === record.commentId && comment.user.login === record.owner && comment.body === record.commentBody);
}

function budgetException(github, evidence, options, target) {
  const comment = evidence.comments.find(c => c.id === options.exception);
  if (!comment || comment.user.login !== options.owner || !["maintain", "admin"].includes(github.actor().permission)) {
    refuse("budget-exception-invalid", "Budget exception lacks current maintainer attribution.");
  }
  const prefix = "<!-- cave-lifecycle-exception:v1 -->\n\n";
  let exception;
  try { if (comment.body.startsWith(prefix)) exception = JSON.parse(comment.body.slice(prefix.length)); }
  catch { /* A malformed exception refuses below. */ }
  if (!exception || !sameUnit({ ...exception, schemaVersion: 1 }, options, target, github.repository) ||
      typeof exception.reason !== "string" || !exception.reason.trim() ||
      typeof exception.expiresAt !== "string" || !Number.isFinite(Date.parse(exception.expiresAt)) || Date.parse(exception.expiresAt) <= Date.now()) {
    refuse("budget-exception-invalid", "Budget exception is expired, incomplete or not exact-unit scoped.");
  }
  return comment;
}

async function fenced(root, options, operation, gate = localGate) {
  const held = gate.acquireMaintenanceGate({ repoDir: root, ownerId: `lifecycle-${options.session}`, purpose: "issue-owned lifecycle allocation or disposition", quiesceTimeoutMs: 0 });
  if (!held.ok) refuse("allocation-fence-unavailable", `Lifecycle fence refused: ${held.reason}.`, "Wait for the current maintenance owner/writers to finish; do not reclaim their lease.");
  const check = () => {
    const heartbeat = gate.heartbeatMaintenanceGate(held.handle);
    if (!heartbeat.ok || !gate.verifyMaintenanceGateOwnership(held.handle).ok) refuse("allocation-lease-lost", "Lifecycle allocation lease was lost; inspect partial state before retrying.");
  };
  let firstFailure;
  try { check(); return await operation(check); }
  catch (error) { firstFailure = error; throw error; }
  finally {
    let released;
    try { released = gate.releaseMaintenanceGate(held.handle); }
    catch { released = { ok: false }; }
    if (!released.ok) {
      if (firstFailure) firstFailure.secondaryFailures = [...(firstFailure.secondaryFailures ?? []), { code: "allocation-lease-release-failed", message: "Lease release is also uncertain; inspect the gate before retrying." }];
      else refuse("allocation-lease-release-failed", "Lifecycle lease release is uncertain; preserve its receipt and inspect the gate.");
    }
  }
}

function unitContext(root, options) {
  validateOptions(options);
  git(root, ["check-ref-format", "--branch", options.branch]);
  const state = inventory(root);
  if (["main", "master", "__dolt_remote_info__"].includes(options.branch)) refuse("protected-branch", "Protected and tool-owned branches cannot be allocated.");
  const parent = path.join(state.primary, ".worktrees");
  if (existsSync(parent) && (lstatSync(parent).isSymbolicLink() || !lstatSync(parent).isDirectory())) refuse("unsafe-worktree-parent", "Worktree parent is not a regular directory.");
  const target = path.join(parent, options.path);
  return { state, target, file: unitFile(state, target) };
}

export async function start(root, options, { github = createGithub(root), gate = localGate } = {}) {
  validateOptions(options);
  ownerEvidence(github, options);
  return fenced(root, options, async check => {
    const { state, target, file } = unitContext(root, options);
    const evidence = ownerEvidence(github, options);
    const prior = readUnit(file);
    const registered = state.worktrees.find(unit => unit.path === target);
    const currentReuse = sameUnit(prior, options, target, github.repository) && prior.phase === "verified" && receiptExists(evidence, prior) && registered?.branch === `refs/heads/${options.branch}` && registered.locked === null && registered.prunable === null && realpathSync(target) === target && state.refs.find(ref => ref.ref === registered.branch)?.symbolicTarget === null;
    for (const name of readdirSync(path.dirname(file))) {
      if (!name.endsWith(".json") || path.join(path.dirname(file), name) === file) continue;
      const otherFile = path.join(path.dirname(file), name);
      if (lstatSync(otherFile).isSymbolicLink() || !lstatSync(otherFile).isFile()) refuse("unsafe-unit-receipt", "Existing unit receipt cannot be safely read.");
      const other = readUnit(otherFile);
      if (other?.repository === github.repository && other.issue === options.issue) {
        if (other.phase === "retired") { verifyRetired(root, other, github.repository, { historicalOnly: currentReuse }); continue; }
        refuse("issue-unit-already-exists", "An existing unit owns this issue; reuse or explicitly disposition that exact unit before allocating another.");
      }
    }
    const retired = prior?.phase === "retired" ? (verifyRetired(root, prior, github.repository), prior) : null;
    const saved = retired ? null : prior;
    const existing = state.worktrees.find(w => w.path === target || w.branch === `refs/heads/${options.branch}`);
    const declaredUnit = evidence.work.unit;
    if (!saved && existing && !existing.primary && existing.path === target && existing.branch === `refs/heads/${options.branch}` &&
        existing.locked === null && existing.prunable === null && realpathSync(target) === target &&
        state.refs.find(r => r.ref === existing.branch)?.symbolicTarget === null &&
        (declaredUnit === `${options.branch} @ .worktrees/${options.path}` || declaredUnit.startsWith(`${options.branch} @ .worktrees/${options.path} · PR #`))) {
      // This is a new, read-back receipt for current explicit ownership. It
      // neither fabricates removed tracker metadata nor clears old claims.
      const record = { schemaVersion: 1, repository: github.repository, issue: options.issue, owner: options.owner, session: options.session, branch: options.branch, path: target, head: existing.head, phase: "verified" };
      const commentBody = `${MARKER}\n\n${JSON.stringify({ ...record, event: "allocation-adoption", authorizesDeletion: false })}`;
      const comment = github.comment(options.issue, commentBody);
      if (comment.body !== commentBody || comment.user?.login !== options.owner || !Number.isSafeInteger(comment.id)) refuse("adoption-receipt-invalid", "Current exact-unit adoption receipt is invalid; preserve the unit.");
      Object.assign(record, { commentId: comment.id, commentBody });
      const fresh = ownerEvidence(github, options);
      const current = inventory(root).worktrees.find(w => w.path === target);
      if (fresh.issue.body !== evidence.issue.body || !receiptExists(fresh, record) || !current || current.branch !== existing.branch || current.head !== existing.head || current.locked !== null) refuse("adoption-unit-drift", "Unit identity or current ownership changed while recording reuse.");
      check();
      save(file, record, true);
      return { schemaVersion: 1, ok: true, action: "start", reused: true, adopted: true, path: target, branch: options.branch, head: current.head, commentId: comment.id, authorizesDeletion: false };
    }
    if (existing || existsSync(target) || state.refs.some(r => r.ref === `refs/heads/${options.branch}`) || saved) {
      if (!sameUnit(saved, options, target, github.repository) || saved.phase !== "verified" || !receiptExists(evidence, saved) ||
          !existing || existing.path !== target || existing.branch !== `refs/heads/${options.branch}` || existing.locked !== null ||
          realpathSync(target) !== target || state.refs.find(r => r.ref === existing.branch)?.symbolicTarget) {
        refuse("existing-unit-unowned", "Existing path/ref/receipt is unowned, owner-held or incomplete for this exact session; preserve it.");
      }
      check();
      return { schemaVersion: 1, ok: true, action: "start", reused: true, path: target, branch: options.branch, head: existing.head, authorizesDeletion: false, commentId: saved.commentId };
    }
    if (state.worktrees.length >= 28) {
      if (!options.exception) refuse("worktree-budget-exceeded", `Worktree budget exhausted (${state.worktrees.length}/28).`, "Reuse your authorized unit or record an exact attributed, expiring exception on the issue before another allocation.");
      budgetException(github, evidence, options, target);
    }
    if (git(state.primary, ["check-ignore", "--quiet", "--", `.worktrees/${options.path}/`], { optional: true }) === null) refuse("worktree-parent-not-ignored", "The .worktrees directory must be ignored before allocation.");
    git(root, ["fetch", "--no-prune", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main"]);
    check();
    const head = oneLine(git(root, ["rev-parse", "--verify", "refs/remotes/origin/main^{commit}"]));
    const record = { schemaVersion: 1, repository: github.repository, issue: options.issue, owner: options.owner, session: options.session, branch: options.branch, path: target, head, phase: "reserved" };
    const commentBody = `${MARKER}\n\n${JSON.stringify({ ...record, event: "allocation-intent" })}`;
    const comment = github.comment(options.issue, commentBody);
    if (comment.body !== commentBody || comment.user?.login !== options.owner || !Number.isSafeInteger(comment.id)) refuse("allocation-receipt-invalid", "Allocation issue receipt is invalid; no worktree was created.");
    Object.assign(record, { commentId: comment.id, commentBody });
    const fresh = ownerEvidence(github, options);
    if (fresh.issue.body !== evidence.issue.body || !receiptExists(fresh, record)) refuse("allocation-owner-drift", "Issue owner or exact receipt changed before allocation.");
    const count = inventory(root).worktrees.length;
    if (count >= 28) {
      if (!options.exception) refuse("worktree-budget-exceeded", `Worktree budget exhausted (${count}/28).`);
      budgetException(github, fresh, options, target);
    }
    check();
    if (retired) record.previousGeneration = archiveRetired(file, retired);
    save(file, record, !retired);
    // After this boundary, failures retain the reservation and every partial
    // path/ref. A later start cannot mistake them for a successful allocation.
    try {
      git(root, ["worktree", "add", "--no-track", "-b", options.branch, target, head]);
      check();
      const created = inventory(root).worktrees.find(w => w.path === target);
      const upstream = git(root, ["config", "--get", `branch.${options.branch}.remote`], { optional: true });
      if (!created || created.head !== head || created.branch !== `refs/heads/${options.branch}` || upstream !== null) refuse("allocation-postcondition-failed", "Created worktree failed exact-head or upstream postconditions.");
      record.phase = "verified";
      save(file, record);
      return { schemaVersion: 1, ok: true, action: "start", reused: false, path: target, branch: options.branch, head, commentId: comment.id, authorizesDeletion: false };
    } catch (error) {
      error.partialState = { path: target, branch: options.branch, expectedHead: head, receipt: file, phase: record.phase };
      throw error;
    }
  }, gate);
}

export async function finish(root, options, { github = createGithub(root), gate = localGate } = {}) {
  validateOptions(options);
  if (!["retained", "ready"].includes(options.disposition) || typeof options.reason !== "string" || !options.reason.trim() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(options.reviewDate ?? "") || !(Date.parse(`${options.reviewDate}T23:59:59Z`) > Date.now())) {
    refuse("disposition-reason-required", "Disposition requires a reason and a future review date.");
  }
  return fenced(root, options, async check => {
    const { state, target, file } = unitContext(root, options);
    const evidence = ownerEvidence(github, options, options.disposition);
    const saved = readUnit(file);
    const unit = state.worktrees.find(w => w.path === target);
    if (!sameUnit(saved, options, target, github.repository) || saved.phase !== "verified" || !receiptExists(evidence, saved) || !unit || unit.branch !== `refs/heads/${options.branch}`) refuse("disposition-unit-unowned", "Exact owned unit and allocation receipt are required.");
    let delivery;
    if (options.disposition === "ready") {
      const unitLine = evidence.work.unit;
      const number = Number(unitLine.match(/ · PR #([1-9][0-9]*)$/)?.[1]);
      if (!Number.isSafeInteger(number) || number <= 0 || typeof github.pullRequest !== "function") refuse("delivery-evidence-missing", "Readiness requires exact protected PR delivery evidence.");
      check();
      const pr = github.pullRequest(number);
      if (pr?.number !== number || pr.state !== "closed" || pr.merged !== true || pr.draft !== false ||
          typeof pr.merged_at !== "string" || !Number.isFinite(Date.parse(pr.merged_at)) || Date.parse(pr.merged_at) > Date.now() ||
          pr.head?.sha !== unit.head || pr.base?.ref !== "main" || pr.base?.repo?.full_name !== github.repository) {
        refuse("delivery-head-unverified", "Exact merged PR delivery/head does not match this unit.");
      }
      delivery = { pullRequest: number, head: unit.head, mergedAt: pr.merged_at, base: "main" };
    }
    const disposition = { event: "disposition", disposition: options.disposition, reason: options.reason, reviewDate: options.reviewDate, head: unit.head, path: target, branch: options.branch, owner: options.owner, session: options.session, authorizesDeletion: false, ...(delivery ? { delivery } : {}) };
    const body = `${MARKER}\n\n${JSON.stringify(disposition)}`;
    check();
    const comment = github.comment(options.issue, body);
    if (comment.body !== body || comment.user?.login !== options.owner) refuse("disposition-receipt-invalid", "Disposition receipt failed exact readback.");
    const current = inventory(root).worktrees.find(w => w.path === target);
    ownerEvidence(github, options, options.disposition);
    if (!current || current.head !== unit.head || current.branch !== unit.branch) refuse("disposition-head-drift", "Unit changed while recording disposition; preserve both receipts.");
    check();
    save(file, { ...saved, disposition, dispositionCommentId: comment.id });
    return { schemaVersion: 1, ok: true, action: "finish", ...disposition, commentId: comment.id };
  }, gate);
}

// Bounded local completion gate: no repository-wide network inventory. This
// checks a current disposition receipt, not delivery, owner release or cleanup
// safety. finish supplies the separately read-back issue receipt.
export function checkCompletion(root, options) {
  const { state, target, file } = unitContext(root, options);
  const saved = readUnit(file), unit = state.worktrees.find(item => item.path === target);
  const disposition = saved?.disposition;
  if (!saved || saved.phase !== "verified" || saved.issue !== options.issue || saved.owner !== options.owner || saved.session !== options.session || saved.path !== target || saved.branch !== options.branch || !unit || unit.branch !== `refs/heads/${options.branch}` || !disposition || !["retained", "ready"].includes(disposition.disposition) || disposition.head !== unit.head || disposition.owner !== options.owner || disposition.session !== options.session || !disposition.reason?.trim() || !(Date.parse(`${disposition.reviewDate}T23:59:59Z`) > Date.now()) || !Number.isSafeInteger(saved.dispositionCommentId)) refuse("current-disposition-required", "Current exact-head unit disposition is missing or overdue.", "Run wt:lifecycle finish for this issue-owned unit with a reason and future review date, then rerun check.");
  return { schemaVersion: 1, ok: true, action: "check", path: target, branch: options.branch, head: unit.head, disposition: disposition.disposition, commentId: saved.dispositionCommentId, authorizesDeletion: false, nextAction: "Retain the unit and receipt; retirement requires a separate current plan and authorization." };
}
