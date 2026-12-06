import { createHash } from "node:crypto";
import { constants, lstatSync, openSync, fstatSync, readFileSync, closeSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { git, inventory, oneLine, refuse, proofGitOptions } from "./git.mjs";
export { proofGitOptions } from "./git.mjs";
import { assertCommittedAutoMerge } from "../worktree-auto-merge-state.mjs";
import { assertEmptyRegularRerere } from "../worktree-rerere-state.mjs";

function stat(file, optional = false) {
  try { return lstatSync(file, { bigint: true }); }
  catch (error) {
    if (optional && error.code === "ENOENT") return null;
    refuse("local-path-unreadable", "A required local proof path is missing or unreadable.");
  }
}

function identity(s) { return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":"); }

export function readRegular(file) {
  const before = stat(file);
  if (!before.isFile() || before.size > 64n * 1024n * 1024n) refuse("unsafe-recovery-file", "Recovery evidence is not a bounded regular file.");
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (identity(fstatSync(fd, { bigint: true })) !== identity(before)) refuse("recovery-file-drift", "Recovery evidence changed while opening.");
    const raw = readFileSync(fd);
    if (BigInt(raw.length) !== before.size || identity(fstatSync(fd, { bigint: true })) !== identity(before) || identity(stat(file)) !== identity(before)) refuse("recovery-file-drift", "Recovery evidence changed during inspection.");
    const text = raw.toString("utf8");
    if (!Buffer.from(text).equals(raw) || text.includes("\0")) refuse("recovery-file-encoding", "Recovery evidence is not complete UTF-8 text.");
    return { text, identity: identity(before), sha256: createHash("sha256").update(raw).digest("hex") };
  } finally { closeSync(fd); }
}

export function parseReflog(text, width) {
  if (![40, 64].includes(width) || !text || !text.endsWith("\n") || text.includes("\0") || text.includes("\r")) refuse("reflog-malformed", "Raw reflog is empty, incomplete or malformed.");
  const oid = new RegExp(`^[a-f0-9]{${width}}$`);
  const roots = new Set();
  const records = text.slice(0, -1).split("\n");
  for (const [index, line] of records.entries()) {
    const tab = line.indexOf("\t");
    const prefix = tab < 0 ? line : line.slice(0, tab);
    const match = prefix.match(/^(\S+) (\S+) ([^<>\t]+) <([^<>\s]+)> ([0-9]+) ([+-][0-9]{4})$/);
    if (!match || !oid.test(match[1]) || !oid.test(match[2]) || !match[3].trim() ||
        (tab < 0 && !(index === 0 && /^0+$/.test(match[1])))) refuse("reflog-malformed", "Raw reflog metadata is invalid; no partial proof was produced.");
    for (const value of [match[1], match[2]]) if (!/^0+$/.test(value)) roots.add(value);
  }
  if (roots.size === 0) refuse("reflog-no-roots", "Raw reflog contains no recovery roots.");
  return [...roots].sort();
}

function walkRegular(dir, visit) {
  const info = stat(dir);
  if (!info.isDirectory()) refuse("unsafe-recovery-directory", "Recovery directory is missing, symbolic or unsafe.");
  for (const name of readdirSync(dir).sort()) {
    const entry = path.join(dir, name), type = stat(entry);
    if (type.isDirectory()) walkRegular(entry, visit);
    else if (type.isFile()) visit(entry);
    else refuse("unsafe-recovery-entry", "Recovery evidence includes a symbolic or non-regular entry.");
  }
}

function workingState(target, exact, depth = 0) {
  if (depth > 32) refuse("submodule-depth", "Submodule proof exceeds the supported recursion bound.");
  if (oneLine(exact(target, ["rev-parse", "--show-toplevel"])) !== target) refuse("submodule-unavailable", "A submodule or worktree cannot be inspected at its exact root.");
  const dirty = exact(target, ["-c", "core.fsmonitor=false", "-c", "core.fileMode=true", "-c", "core.trustctime=true", "-c", "core.checkStat=default", "-c", "core.ignoreStat=false", "-c", "status.showUntrackedFiles=all", "status", "--porcelain=v2", "-z", "--untracked-files=all", "--ignored=matching", "--ignore-submodules=none"]);
  if (dirty) refuse("worktree-has-state", "Tracked, untracked, ignored or submodule evidence remains in the candidate.");
  const flags = exact(target, ["-c", "core.fsmonitor=false", "ls-files", "-v", "-z"]);
  for (const record of flags.split("\0").filter(Boolean)) if (/^[a-zS]/.test(record)) refuse("hidden-index-state", "Assume-unchanged or skip-worktree state remains in the candidate.");
  if (exact(target, ["clean", "-ndx", "-d", "--", "."])) refuse("worktree-clean-preview-nonempty", "Git clean preview exposes additional candidate data.");
  const index = exact(target, ["ls-files", "--stage", "-z"]);
  for (const entry of index.split("\0").filter(Boolean)) {
    const match = entry.match(/^(\d+) ([a-f0-9]+) (\d)\t([\s\S]*)$/);
    if (!match || match[3] !== "0") refuse("index-malformed", "Index contains unresolved or malformed records.");
    if (match[1] === "160000") {
      const nested = path.resolve(target, match[4]);
      if (!nested.startsWith(`${target}${path.sep}`) || realpathSync(nested) !== nested) refuse("unsafe-submodule-path", "Submodule path is not canonical and contained.");
      if (oneLine(exact(nested, ["rev-parse", "--verify", "HEAD"])) !== match[2]) refuse("submodule-head-drift", "Submodule HEAD differs from its recorded index.");
      workingState(nested, exact, depth + 1);
    }
  }
}

export function collectLocalEvidence(root, candidate, { progress = () => {} } = {}) {
  const options = proofGitOptions();
  const exact = (cwd, args) => { progress(); const result = git(cwd, args, options); progress(); return result; };
  const state = inventory(root, options);
  const target = candidate.path ?? candidate.target;
  if (!path.isAbsolute(target ?? "") || realpathSync(target) !== target || !stat(target).isDirectory()) refuse("unsafe-candidate-path", "Candidate path must be one canonical existing directory.");
  const unit = state.worktrees.find(w => w.path === target);
  if (!unit || unit.primary || unit.locked !== null || unit.prunable !== null) refuse("candidate-protected", "Candidate is primary, owner-locked, prunable or not registered.");
  const branch = candidate.branch;
  const ref = `refs/heads/${branch}`;
  if (branch && ["main", "master", "__dolt_remote_info__"].includes(branch)) refuse("protected-ref", "Protected or tool-owned ref cannot be retired.");
  const local = state.refs.find(r => r.ref === ref);
  if (!branch || !local || local.symbolicTarget || unit.branch !== ref || unit.head !== candidate.head || local.head !== candidate.head) refuse("candidate-head-drift", "Candidate branch, HEAD, registration or ref identity changed.");
  if (stat(path.join(state.commonDir, "info", "grafts"), true) || exact(root, ["for-each-ref", "--format=%(refname)", "refs/replace"]) || oneLine(exact(root, ["rev-parse", "--is-shallow-repository"])) !== "false") refuse("unsafe-object-history", "Grafts, replacements or shallow history prevent a complete retention proof.");
  workingState(target, exact);
  const format = oneLine(exact(target, ["rev-parse", "--show-object-format"]));
  const width = format === "sha1" ? 40 : format === "sha256" ? 64 : 0;
  if (!width) refuse("object-format-unknown", "Unsupported Git object format.");
  const oidPattern = new RegExp(`^[a-f0-9]{${width}}$`);
  const recoveryOids = new Set([candidate.head]);
  const files = [];
  const log = file => {
    const value = readRegular(file);
    for (const oid of parseReflog(value.text, width)) recoveryOids.add(oid);
    files.push({ file, identity: value.identity, sha256: value.sha256 });
  };
  const branchLog = oneLine(exact(target, ["rev-parse", "--path-format=absolute", "--git-path", `logs/${ref}`]));
  if (!branchLog.startsWith(`${state.commonDir}/logs/refs/heads/`)) refuse("branch-reflog-escaped", "Branch reflog path escaped the expected namespace.");
  for (let parent = path.dirname(branchLog); parent !== state.commonDir; parent = path.dirname(parent)) {
    if (!parent.startsWith(`${state.commonDir}${path.sep}`) || !stat(parent).isDirectory()) refuse("unsafe-reflog-parent", "Branch reflog parent is unsafe.");
  }
  log(branchLog);
  const admin = oneLine(exact(target, ["rev-parse", "--absolute-git-dir"]));
  if (!admin.startsWith(`${state.commonDir}/worktrees/`) || realpathSync(admin) !== admin || !stat(admin).isDirectory()) refuse("unsafe-worktree-admin", "Worktree admin directory is not canonical and contained.");
  const logs = path.join(admin, "logs");
  if (!stat(path.join(logs, "HEAD")).isFile()) refuse("head-reflog-missing", "Private HEAD reflog is missing.");
  walkRegular(logs, log);
  const privateRefs = new Map();
  for (const line of exact(target, ["for-each-ref", "--format=%(objectname) %(refname)", "refs/bisect", "refs/rewritten", "refs/worktree"]).split("\n").filter(Boolean)) {
    const [oid, name, extra] = line.split(" ");
    if (extra || !oidPattern.test(oid) || !/^refs\/(bisect|rewritten|worktree)\//.test(name)) refuse("private-ref-malformed", "Private worktree ref inventory is malformed.");
    privateRefs.set(name, oid); recoveryOids.add(oid);
  }
  const rawRefs = path.join(admin, "refs");
  if (stat(rawRefs, true)) walkRegular(rawRefs, file => {
    const name = path.relative(admin, file).split(path.sep).join("/");
    const oid = readRegular(file);
    if (!privateRefs.has(name) || oid.text !== `${privateRefs.get(name)}\n`) refuse("unknown-private-ref", "Raw private ref is unknown, symbolic or differs from Git's inventory.");
    files.push({ file, identity: oid.identity, sha256: oid.sha256 });
  });
  const plainFiles = /^(HEAD|commondir|gitdir|index|config\.worktree|COMMIT_EDITMSG|sharedindex\.[a-f0-9]+)$/;
  for (const name of readdirSync(admin).sort()) {
    const file = path.join(admin, name), info = stat(file);
    if (name.endsWith(".lock") || info.isSymbolicLink()) refuse("admin-state-protected", "Locked or symbolic admin state remains.");
    if (plainFiles.test(name)) { if (!info.isFile()) refuse("admin-type-invalid", "Admin state is not a regular file."); }
    else if (["logs", "refs"].includes(name)) { if (!info.isDirectory()) refuse("admin-type-invalid", "Admin namespace is not a directory."); }
    else if (name === "MERGE_RR") assertEmptyRegularRerere(file);
    else if (name === "AUTO_MERGE") assertCommittedAutoMerge(file, oneLine(exact(target, ["rev-parse", "--verify", `${candidate.head}^{tree}`])));
    else if (["ORIG_HEAD", "FETCH_HEAD"].includes(name)) {
      const value = readRegular(file);
      if (!value.text || !value.text.endsWith("\n")) refuse("recovery-oid-malformed", "Recovery OID file is incomplete.");
      for (const line of value.text.slice(0, -1).split("\n")) {
        const oid = name === "FETCH_HEAD" ? line.split("\t")[0] : line;
        if (!oidPattern.test(oid) || (name === "FETCH_HEAD" && !line.includes("\t"))) refuse("recovery-oid-malformed", "Recovery OID file is malformed.");
        recoveryOids.add(oid);
      }
      files.push({ file, identity: value.identity, sha256: value.sha256 });
    } else refuse("admin-state-protected", `Unknown or active worktree admin state: ${name}.`);
  }
  // Retention is proved by the remote producer. This producer only enumerates
  // every root and refuses non-commit roots rather than silently peeling tags.
  for (const oid of recoveryOids) if (oneLine(exact(target, ["cat-file", "-t", oid])) !== "commit") refuse("noncommit-recovery-root", "A recovery object requires exact-object retention proof.");
  return { schemaVersion: 1, authorizesDeletion: false, path: target, branch, head: candidate.head, commonDir: state.commonDir, pathIdentity: identity(stat(target)), admin, recoveryOids: [...recoveryOids].sort(), files };
}
