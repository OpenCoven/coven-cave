import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { lstatSync, openSync, closeSync, fsyncSync, constants } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { inventory, git, proofGitOptions, refuse, LifecycleRefusal } from "./git.mjs";
import { plan } from "./plan.mjs";
import { verifyManifest } from "./manifest.mjs";
import { createGithub } from "./github.mjs";
import { collectBranchEvidence, assertRemoved } from "./branch-proof.mjs";
import { collectRemoteEvidence } from "./remote-proof.mjs";
import { digestEvidence } from "./evidence.mjs";
import { openJournal } from "./journal.mjs";
import { readGuardReceipt as guardReceipt, validateRecovery } from "./history.mjs";
import * as maintenance from "../maintenance-gate.mjs";
import { recordUnitRetirement } from "./allocation.mjs";

const defaultGate = { acquire: maintenance.acquireMaintenanceGate, verify: maintenance.verifyMaintenanceGateOwnership, heartbeat: maintenance.heartbeatMaintenanceGate, release: maintenance.releaseMaintenanceGate };

export async function terminalAuthorization(manifest) {
  if (!process.stdin.isTTY || !process.stderr.isTTY) refuse("interactive-authorization-required", "Agent/noninteractive apply has no trusted user approval receipt transport.", "A maintainer can run wt:lifecycle apply --manifest <file> directly in an interactive terminal and confirm the displayed exact batch digest.");
  process.stderr.write(`Local-only retirement in ${manifest.repository}; issue #${manifest.issue}; owner ${manifest.owner}; session ${manifest.session}.\n${JSON.stringify(manifest.candidates, null, 2)}\nExpires ${manifest.expiresAt}. Remote refs will be retained.\n`);
  const input = createInterface({ input: process.stdin, output: process.stderr });
  let answer;
  try { answer = await input.question(`Type the complete manifest digest to authorize this invocation: ${manifest.digest}\n> `); }
  finally { input.close(); }
  if (answer !== manifest.digest) refuse("authorization-declined", "Exact batch digest was not confirmed.");
  return { digest: manifest.digest, operator: manifest.owner, expiresAt: manifest.expiresAt, source: "direct-terminal" };
}

function strictGuard(root, candidate, proof, receiptFile, authority) {
  const env = proofGitOptions().env;
  // Test modes are never inherited into the production guard.
  for (const key of ["WT_GUARD_BYPASS", "WT_GUARD_TEST_MODE", "WT_GUARD_TEST_LSOF_BIN"]) delete env[key];
  const source = proof.remote.sources.find(item => { authority(); return git(root, ["merge-base", "--is-ancestor", candidate.head, item.commit], { optional: true }) !== null; });
  if (!source) refuse("strict-retention-unavailable", "No one exact remote source retains this worktree head.");
  const mode = source.ref.startsWith("refs/tags/") ? "--retained-by-remote-tag" : "--retained-by-remote-branch";
  const guard = fileURLToPath(new URL("../worktree-guard.mjs", import.meta.url));
  const fd = openSync(receiptFile, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), 0o600);
  let result;
  try {
    const directory = openSync(path.dirname(receiptFile), constants.O_RDONLY);
    try { fsyncSync(directory); } finally { closeSync(directory); }
    result = spawnSync(process.execPath, [guard, "--strict-worktree-remove", candidate.path, "--expected-head", candidate.head, mode, "origin", source.ref, "--expected-remote-oid", source.oid], { cwd: root, env, encoding: "utf8", stdio: ["ignore", fd, "pipe"], timeout: 60_000, maxBuffer: 1024 * 1024 });
    fsyncSync(fd);
  } finally { closeSync(fd); }
  if (result.status !== 0 || result.error || result.stderr) refuse("strict-guard-refused", "The production strict guard refused. Begin a new reviewed batch after resolving its blocker.");
  authority();
  return guardReceipt(receiptFile, candidate);
}

// No timeout that silently abandons a live removal. A failed renewal terminates
// the child and waits for its exit; its journal remains an uncertain transaction.
async function removeWorktree(root, candidate, renew) {
  const child = spawn("git", ["-C", root, "worktree", "remove", "--", candidate.path], { env: proofGitOptions().env, stdio: "ignore" });
  let first;
  const timer = setInterval(() => { try { renew(); } catch (error) { first ??= error; child.kill("SIGTERM"); } }, 20_000);
  try {
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", code => code === 0 ? resolve() : reject(first ?? Object.assign(new Error("Non-forced worktree removal failed; inspect journal and remaining paths."), { code: "worktree-removal-failed" })));
    });
    if (first) throw first;
  } finally { clearInterval(timer); }
}

function sameProof(actual, expected) {
  const withoutTransition = value => { const copy = structuredClone(value); if (copy.local) delete copy.local.removalVerified; return copy; };
  if (digestEvidence(withoutTransition(actual)) !== digestEvidence(withoutTransition(expected))) refuse("approved-proof-changed", "Current unit/source proof differs from the reviewed proposal; preserve and regenerate it.");
}

export async function apply(root, manifest, { github, runtime, gate = defaultGate, authorize = terminalAuthorization, checkpoint = () => {} } = {}) {
  const initial = inventory(root);
  const useDefaultGithub = !github;
  github ??= createGithub(root);
  verifyManifest(manifest, { repository: github.repository, commonDir: initial.commonDir });
  const actor = await github.actor();
  if (actor.login !== manifest.owner || !["maintain", "admin"].includes(actor.permission)) refuse("maintainer-required", "Current batch application requires its connected repository maintainer.");
  if (manifest.proofs.some(proof => !Array.isArray(proof.blockers) || proof.blockers.length || !proof.local || !proof.remote || !proof.ownership || !proof.runtime || !proof.activity)) refuse("proposal-blocked", "A blocked or incomplete proposal cannot be applied.");
  // Code adapters are trusted application dependencies. The CLI exposes no JSON,
  // environment toggle or command flag that can substitute for this callback.
  const authorization = await authorize(manifest);
  function authority() {
    verifyManifest(manifest, { repository: github.repository, commonDir: initial.commonDir });
    if (!authorization || authorization.digest !== manifest.digest || authorization.operator !== manifest.owner || !authorization.source || Date.parse(authorization.expiresAt) > Date.parse(manifest.expiresAt) || !(Date.parse(authorization.expiresAt) > Date.now())) refuse("authorization-invalid", "Current exact-manifest authorization is missing or expired.");
  }
  authority();
  const acquired = gate.acquire({ ownerId: `lifecycle-${manifest.digest.slice(0, 24)}`, purpose: "manual-local-lifecycle", repoDir: root });
  if (!acquired.ok) refuse("maintenance-gate-unavailable", "Required maintenance lease could not be acquired; no fallback profile was selected.");
  const handle = acquired.handle;
  let first, output;
  try {
    let lastRenewal = Date.now();
    function renew() {
      authority();
      if (Date.now() - lastRenewal >= 20_000) {
        if (!gate.heartbeat(handle).ok) refuse("maintenance-lease-lost", "Maintenance renewal failed; stop all later transactions.");
        lastRenewal = Date.now();
      }
    }
    function held() { renew(); if (!gate.verify(handle).ok) refuse("maintenance-lease-lost", "Maintenance ownership is no longer verified."); }
    if (useDefaultGithub) github = createGithub(root, { progress: renew });
    held();
    const journal = openJournal(manifest);
    if (!journal.events.length) journal.append({ phase: "planned", protectedRefs: initial.refs.filter(ref => !manifest.candidates.some(unit => ref.ref === `refs/heads/${unit.branch}`)) });
    const protectedRefs = journal.events[0].protectedRefs;
    if (!Array.isArray(protectedRefs)) refuse("journal-state-invalid", "Journal has no protected-ref baseline.");
    const protectedCheck = () => {
      const current = inventory(root).refs.filter(ref => !manifest.candidates.some(unit => ref.ref === `refs/heads/${unit.branch}`));
      if (digestEvidence(current) !== digestEvidence(protectedRefs)) refuse("protected-refs-changed", "Refs outside the exact candidate batch changed; stop and inspect.");
    };
    const approval = { repository: manifest.repository, issue: manifest.issue, owner: manifest.owner, session: manifest.session, manifest: manifest.digest, candidates: manifest.candidates, expiresAt: authorization.expiresAt, profile: manifest.profile };
    const posted = await github.comment(manifest.issue, `<!-- cave-lifecycle-approval:v1 -->\n\n${JSON.stringify(approval)}`);
    journal.append({ phase: "authorized", comment: posted.id, source: authorization.source });
    const receipts = [];
    for (const [index, candidate] of manifest.candidates.entries()) {
      const expected = manifest.proofs[index];
      const events = () => journal.events.filter(event => event.index === index);
      let latest = events().at(-1);
      const recoveryHistory = () => {
        const history = validateRecovery(root, candidate, expected.recovery);
        if (expected.recovery.manifest.repository !== manifest.repository) refuse("recovery-history-invalid", "Historical source belongs to another repository.");
        const clean = value => { const result = structuredClone(value); delete result.removalVerified; return result; };
        if (digestEvidence(clean(history.proof.local)) !== digestEvidence(clean(expected.local))) refuse("recovery-local-proof-changed", "Recovery lost its original local recovery roots or identity.");
        return history;
      };
      if (!latest && expected.recovery) {
        const prior = recoveryHistory();
        if (expected.recovery.branchDeleted && inventory(root).refs.some(ref => ref.ref === `refs/heads/${candidate.branch}`)) refuse("branch-recreated", "The deleted branch generation was recreated.");
        journal.append({ phase: "removal-started", index, guardReceipt: prior.guardReceipt, recoveryDigest: expected.recovery.manifest.digest });
        journal.append({ phase: expected.recovery.branchDeleted ? "branch-started" : "worktree-verified", index });
        latest = events().at(-1);
      }
      const recordedGuard = () => {
        const event = events().filter(event => event.phase === "removal-started").at(-1);
        if (expected.recovery) {
          const prior = recoveryHistory();
          if (event?.guardReceipt !== prior.guardReceipt || event.recoveryDigest !== expected.recovery.manifest.digest) refuse("journal-state-invalid", "Recovery journal lost its historical guard binding.");
          return prior.guard;
        }
        if (!event || typeof event.guardReceipt !== "string" || path.dirname(event.guardReceipt) !== path.dirname(journal.path) || !path.basename(event.guardReceipt).startsWith(`${manifest.digest}-${index}-`) || !event.guardReceipt.endsWith(".guard.json")) refuse("journal-state-invalid", "Recovery has no bounded production guard receipt.");
        return guardReceipt(event.guardReceipt, candidate);
      };
      if (events().some(event => event.phase === "guard-refused")) refuse("strict-guard-batch-stopped", "A strict guard refusal permanently stopped this batch; regenerate after resolving it.");
      const reprove = async (removed = false, deleted = false) => {
        held(); protectedCheck();
        if (expected.recovery) recoveryHistory();
        const result = await plan(root, { issue: manifest.issue, owner: manifest.owner, session: manifest.session, candidates: [candidate] }, {
          github, runtime, progress: renew,
          ...(removed ? { local: () => {
            if (deleted) {
              const remaining = assertRemoved(root, candidate, expected.local);
              if (remaining.refs.some(ref => ref.ref === `refs/heads/${candidate.branch}`)) refuse("branch-recreated", "A deleted branch generation reappeared.");
              return { ...expected.local, removalVerified: true };
            }
            return collectBranchEvidence(root, candidate, expected.local);
          } } : {}),
        });
        if (!result.ok) {
          const first = result.blockers[0];
          const error = new LifecycleRefusal(first.code, first.message, first.nextAction);
          error.blockers = result.blockers;
          try { journal.append({ phase: "proof-refused", candidateIndex: index, blockers: result.blockers }); }
          catch { error.secondaryFailures = [{ code: "proof-refusal-journal-failed", message: "The first proof refusal could not also be recorded in the journal." }]; }
          throw error;
        }
        const actual = { ...result.manifest.proofs[0], ...(expected.recovery ? { recovery: expected.recovery } : {}) };
        sameProof(actual, expected);
        held(); protectedCheck();
        return actual;
      };
      const absent = () => { try { lstatSync(candidate.path); return false; } catch (error) { if (error.code === "ENOENT") return true; throw error; } };
      if (latest?.phase === "complete" || latest?.phase === "branch-started") {
        const state = inventory(root), remaining = state.refs.find(ref => ref.ref === `refs/heads/${candidate.branch}`);
        if (!remaining) {
          await reprove(true, true);
          const guard = recordedGuard();
          if (latest.phase !== "complete") journal.append({ phase: "complete", index, guard });
          recordUnitRetirement(root, candidate, manifest, index);
          receipts.push({ ...candidate, guard, worktreeRemoved: true, branchRemoved: true, replay: true });
          continue;
        }
        if (latest.phase === "complete") refuse("branch-recreated", "A completed branch ref was recreated; preserve it.");
      }
      if (!latest || latest.phase === "proved" || latest.phase === "removal-started") {
        if (latest?.phase === "removal-started" && absent()) {
          recordedGuard();
          await reprove(true); journal.append({ phase: "worktree-verified", index });
        } else {
          const proof = await reprove();
          journal.append({ phase: "proved", index, local: proof.local });
          await checkpoint("proved", candidate);
          held();
          const receiptFile = path.join(path.dirname(journal.path), `${manifest.digest}-${index}-${randomUUID()}.guard.json`);
          journal.append({ phase: "removal-started", index, guardReceipt: receiptFile });
          let guard;
          try { guard = strictGuard(root, candidate, proof, receiptFile, held); }
          catch (error) { if (error.code === "strict-guard-refused") journal.append({ phase: "guard-refused", index, code: error.code }); throw error; }
          await removeWorktree(root, candidate, () => { if (!gate.heartbeat(handle).ok) refuse("maintenance-lease-lost", "Maintenance lease lost during removal."); authority(); });
          await checkpoint("removed", candidate);
          held(); assertRemoved(root, candidate, proof.local); protectedCheck();
          journal.append({ phase: "worktree-verified", index, guard });
        }
      }
      latest = events().at(-1);
      if (!["worktree-verified", "branch-started"].includes(latest?.phase)) refuse("journal-state-invalid", "Journal transaction phase cannot be resumed safely.");
      await reprove(true);
      journal.append({ phase: "branch-started", index });
      await checkpoint("branch-started", candidate);
      held();
      collectBranchEvidence(root, candidate, expected.local);
      held();
      git(root, ["update-ref", "--no-deref", "-d", `refs/heads/${candidate.branch}`, candidate.head]);
      await checkpoint("branch-deleted", candidate);
      held(); assertRemoved(root, candidate, expected.local); protectedCheck();
      if (inventory(root).refs.some(ref => ref.ref === `refs/heads/${candidate.branch}`)) refuse("branch-delete-unverified", "Local branch ref remains after compare-delete.");
      // Recheck retained destinations after the mutation, including old private
      // recovery roots that disappeared with the worktree admin directory.
      sameProof({ ...expected, remote: collectRemoteEvidence(root, { ...candidate, recoveryOids: expected.local.recoveryOids }, { archiveRefs: expected.ownership.archiveRefs, progress: renew }) }, expected);
      const guard = recordedGuard();
      journal.append({ phase: "complete", index, guard });
      await checkpoint("complete", candidate);
      recordUnitRetirement(root, candidate, manifest, index);
      receipts.push({ ...candidate, guard, worktreeRemoved: true, branchRemoved: true, replay: false });
    }
    held(); protectedCheck();
    const final = inventory(root);
    output = { schemaVersion: 1, ok: true, action: "apply", profile: manifest.profile, manifest: manifest.digest, journal: journal.path, receipts, registrations: final.worktrees.length, localBranches: final.refs.length, remoteRefsRetained: true, authorizesDeletion: false };
  } catch (error) { first = error; }
  finally {
    let released;
    try { released = gate.release(handle); } catch { released = { ok: false }; }
    if (!released.ok) {
      if (first) first.secondaryFailures = [...(first.secondaryFailures ?? []), { code: "maintenance-release-failed", message: "Maintenance lease release failed; inspect the held gate." }];
      else first = Object.assign(new Error("Maintenance lease release failed; inspect the held gate."), { code: "maintenance-release-failed" });
    }
  }
  if (first) throw first;
  return output;
}
