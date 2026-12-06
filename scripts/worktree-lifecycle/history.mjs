import path from "node:path";
import { inventory, refuse } from "./git.mjs";
import { readRegular } from "./local-proof.mjs";
import { verifyManifest } from "./manifest.mjs";
import { openJournal } from "./journal.mjs";
import { assertRemoved } from "./branch-proof.mjs";
import { digestEvidence } from "./evidence.mjs";

export function readGuardReceipt(file, candidate) {
  const raw = readRegular(file).text;
  let value;
  try { value = JSON.parse(raw); } catch { /* Refuse below. */ }
  if (!/^[^\n]+\n$/.test(raw) || Object.keys(value ?? {}).sort().join() !== "head,mode,ok,path" || value.ok !== true || value.mode !== "strict-worktree-remove" || value.path !== candidate.path || value.head !== candidate.head) refuse("strict-guard-refused", "The production strict guard returned an invalid receipt.");
  return value;
}

// Validate historical crash evidence without making expired authority current.
// A caller may use this only to prove an earlier local transaction; any new
// apply still requires a freshly generated manifest and current authorization.
export function historicalRemoval(root, manifest, index, { complete = false, depth = 0, currentAbsence = true } = {}) {
  if (depth > 8) refuse("recovery-history-too-deep", "Recovery history exceeds the supported review bound.");
  const state = inventory(root);
  verifyManifest(manifest, { now: Date.parse(manifest.createdAt), commonDir: state.commonDir });
  if (!Number.isSafeInteger(index) || index < 0 || index >= manifest.candidates.length) refuse("retirement-history-invalid", "Historical retirement index is invalid.");
  const candidate = manifest.candidates[index], proof = manifest.proofs[index];
  const journal = openJournal(manifest, { create: false });
  const events = journal.events.filter(event => event.index === index);
  if (events.some(event => event.phase === "guard-refused") || !events.some(event => event.phase === "removal-started") || complete && events.at(-1)?.phase !== "complete") refuse("retirement-history-unverified", "Historical journal does not verify the required transaction.");
  const event = events.filter(event => event.phase === "removal-started").at(-1);
  if (proof.recovery) {
    const prior = validateRecovery(root, candidate, proof.recovery, depth + 1, currentAbsence);
    if (event.guardReceipt !== prior.guardReceipt || event.recoveryDigest !== proof.recovery.manifest.digest) refuse("retirement-history-invalid", "Recovered transaction does not bind its original guard receipt.");
  } else if (typeof event.guardReceipt !== "string" || path.dirname(event.guardReceipt) !== path.dirname(journal.path) || !path.basename(event.guardReceipt).startsWith(`${manifest.digest}-${index}-`) || !event.guardReceipt.endsWith(".guard.json")) refuse("retirement-history-invalid", "Historical guard receipt escaped its exact batch.");
  const guard = readGuardReceipt(event.guardReceipt, candidate);
  if (currentAbsence) assertRemoved(root, candidate, proof.local);
  if (currentAbsence && complete && state.refs.some(ref => ref.ref === `refs/heads/${candidate.branch}`)) refuse("retirement-generation-recreated", "A retired ref was recreated; preserve that generation.");
  return { candidate, proof, journal: journal.path, guard, guardReceipt: event.guardReceipt, branchStarted: events.some(event => event.phase === "branch-started"), events };
}

export function validateRecovery(root, candidate, recovery, depth = 0, currentAbsence = true) {
  if (!recovery || Object.keys(recovery).sort().join() !== "branchDeleted,index,manifest" || typeof recovery.branchDeleted !== "boolean") refuse("recovery-history-invalid", "Recovery proposal is missing its exact historical transaction.");
  const prior = historicalRemoval(root, recovery.manifest, recovery.index, { depth, currentAbsence });
  if (digestEvidence(prior.candidate) !== digestEvidence(candidate) || recovery.branchDeleted && !prior.branchStarted) refuse("recovery-history-invalid", "Recovery scope differs from its recorded interrupted transaction.");
  return prior;
}
