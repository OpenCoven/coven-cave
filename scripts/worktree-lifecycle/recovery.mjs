import { lstatSync } from "node:fs";
import { inventory, refuse } from "./git.mjs";
import { createGithub } from "./github.mjs";
import { verifyManifest, makeManifest } from "./manifest.mjs";
import { openJournal } from "./journal.mjs";
import { historicalRemoval } from "./history.mjs";
import { collectLocalEvidence } from "./local-proof.mjs";
import { collectBranchEvidence, assertRemoved } from "./branch-proof.mjs";
import { plan } from "./plan.mjs";

export async function recoverPlan(root, previous, options, { github = createGithub(root), runtime } = {}) {
  const state = inventory(root);
  if (!/^[\w.-]{1,100}$/.test(options.owner ?? "") || !/^[\w.-]{1,160}$/.test(options.session ?? "")) refuse("recovery-owner-required", "Recovery requires a current owner and acting session.");
  // Historical digest verification is deliberately separate from current apply
  // expiry checks. This reads facts, never revives the earlier authorization.
  verifyManifest(previous, { now: Date.parse(previous.createdAt), repository: github.repository, commonDir: state.commonDir });
  const journal = openJournal(previous, { create: false }), candidates = [], recoveries = new Map();
  for (const [index, candidate] of previous.candidates.entries()) {
    const events = journal.events.filter(event => event.index === index);
    if (events.at(-1)?.phase === "complete") historicalRemoval(root, previous, index, { complete: true });
    candidates.push(candidate);
    let absent = false;
    try { lstatSync(candidate.path); } catch (error) { if (error.code !== "ENOENT") throw error; absent = true; }
    if (!absent) continue; // A fresh ordinary local proof must pass; partial paths refuse.
    const history = historicalRemoval(root, previous, index);
    const branch = state.refs.find(ref => ref.ref === `refs/heads/${candidate.branch}`);
    if (!branch && !history.branchStarted) refuse("recovery-branch-absence-unrecorded", "Branch disappeared before a recorded compare-delete; preserve for review.");
    recoveries.set(candidate.path, { manifest: previous, index, branchDeleted: !branch });
  }
  if (!candidates.length) refuse("recovery-already-complete", "Every recorded transaction is already verified complete; no new cleanup proposal is needed.");
  const scope = { issue: previous.issue, owner: options.owner, session: options.session, candidates };
  const result = await plan(root, scope, { github, runtime, local: (cwd, candidate, settings) => {
    const recovery = recoveries.get(candidate.path);
    if (!recovery) return collectLocalEvidence(cwd, candidate, settings);
    const history = historicalRemoval(cwd, previous, recovery.index);
    if (!recovery.branchDeleted) return collectBranchEvidence(cwd, candidate, history.proof.local);
    const current = assertRemoved(cwd, candidate, history.proof.local);
    if (current.refs.some(ref => ref.ref === `refs/heads/${candidate.branch}`)) refuse("branch-recreated", "A deleted branch generation was recreated.");
    return { ...history.proof.local, removalVerified: true };
  } });
  const proofs = result.manifest.proofs.map(proof => recoveries.has(proof.path) ? { ...proof, recovery: recoveries.get(proof.path) } : proof);
  return { ...result, action: "recover", recoveryOf: previous.digest, manifest: makeManifest(result.manifest, proofs), nextAction: result.ok ? "Review this fresh recovery proposal and obtain new exact-manifest authorization; old authority remains expired." : result.nextAction };
}
