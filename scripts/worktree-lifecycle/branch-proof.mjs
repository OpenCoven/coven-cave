import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import { inventory, git, oneLine, refuse } from "./git.mjs";
import { readRegular, parseReflog } from "./local-proof.mjs";

export function assertRemoved(root, candidate, prior) {
  const state = inventory(root);
  if (prior?.path !== candidate.path || prior.branch !== candidate.branch || prior.head !== candidate.head || prior.commonDir !== state.commonDir || !Array.isArray(prior.recoveryOids) || !prior.recoveryOids.includes(candidate.head)) refuse("removal-receipt-invalid", "Recorded pre-removal evidence does not bind this unit.");
  try { lstatSync(candidate.path); refuse("removed-path-recreated", "The removed path exists; preserve it for inspection."); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  // Parent resolution detects retargeted symlinks even when the leaf is absent.
  if (realpathSync(path.dirname(candidate.path)) !== path.dirname(candidate.path)) refuse("removed-parent-drift", "The removed path parent changed identity.");
  if (state.worktrees.some(unit => unit.path === candidate.path || unit.branch === `refs/heads/${candidate.branch}`)) refuse("removed-registration-recreated", "The path or branch is registered in a worktree.");
  try { lstatSync(prior.admin); refuse("removed-admin-remains", "The former worktree admin path remains or was recreated."); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  return state;
}

export function collectBranchEvidence(root, candidate, prior) {
  const state = assertRemoved(root, candidate, prior);
  const ref = `refs/heads/${candidate.branch}`;
  if (["main", "master", "__dolt_remote_info__"].includes(candidate.branch)) refuse("protected-ref", "Protected ref cannot be retired.");
  const current = state.refs.find(item => item.ref === ref);
  if (!current || current.symbolicTarget || current.head !== candidate.head) refuse("branch-head-drift", "Remaining branch is missing, symbolic or changed.");
  if (oneLine(git(root, ["rev-parse", "--is-shallow-repository"])) !== "false" || git(root, ["for-each-ref", "--format=%(refname)", "refs/replace"])) refuse("unsafe-object-history", "Replacement or shallow history prevents branch retention proof.");
  try { lstatSync(path.join(state.commonDir, "info/grafts")); refuse("unsafe-object-history", "Graft history prevents branch retention proof."); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const previous = prior.files.find(file => file.file === path.join(state.commonDir, "logs", ref));
  if (!previous) refuse("branch-reflog-missing", "The original branch recovery log was not recorded.");
  const value = readRegular(previous.file);
  if (value.sha256 !== previous.sha256 || value.identity !== previous.identity) refuse("branch-reflog-drift", "The remaining branch recovery log changed after removal.");
  const roots = [...new Set([...prior.recoveryOids, ...parseReflog(value.text, candidate.head.length)])].sort();
  for (const oid of roots) if (oneLine(git(root, ["cat-file", "-t", oid])) !== "commit") refuse("recovery-object-missing", "A recorded recovery root is no longer a commit.");
  return { ...prior, recoveryOids: roots, removalVerified: true };
}
