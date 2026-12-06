import { createHash } from "node:crypto";
import path from "node:path";
import { refuse, ownershipTerms } from "./git.mjs";
import { validateIssueEvidence } from "./github.mjs";

const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
export const digestEvidence = value => createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const fullOid = value => typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const repoName = value => typeof value === "string" && /^[\w.-]+\/[\w.-]+$/.test(value);
const fail = (code, message) => refuse(code, message, "Refresh the complete scoped source or resolve its exact owner/activity blocker; preserve the unit until then.");

function bookkeeping(comment, data, candidate) {
  const prefix = "<!-- cave-lifecycle-approval:v1 -->\n\n";
  if (!comment.body.startsWith(prefix)) return false;
  try {
    const value = JSON.parse(comment.body.slice(prefix.length));
    return Object.keys(value).sort().join() === "candidates,expiresAt,issue,manifest,owner,profile,repository,session" && value.repository === data.repository && value.owner === comment.user.login && ["write", "maintain", "admin"].includes(data.permissions[value.owner]) && value.profile === "manual-local-only" && /^[a-f0-9]{64}$/.test(value.manifest) && Number.isSafeInteger(value.issue) && value.issue > 0 && /^[\w.-]{1,160}$/.test(value.session) && Number.isFinite(Date.parse(value.expiresAt)) && Array.isArray(value.candidates) && value.candidates.length > 0 && value.candidates.length <= 64 && value.candidates.every(unit => Object.keys(unit).sort().join() === "branch,head,path" && typeof unit.path === "string" && path.isAbsolute(unit.path) && path.normalize(unit.path) === unit.path && typeof unit.branch === "string" && fullOid(unit.head)) && value.candidates.some(unit => unit.path === candidate.path && unit.branch === candidate.branch && unit.head === candidate.head);
  } catch { return false; }
}

function releasesUnit(release, candidate) {
  if (!release) return false;
  if (release.candidates !== undefined && ["path", "branch", "head"].some(key => Object.hasOwn(release, key))) return false;
  const units = release.candidates ?? [{ path: release.path, branch: release.branch, head: release.head }];
  return Array.isArray(units) && units.length > 0 && units.length <= 64 && new Set(units.map(unit => unit?.path)).size === units.length && new Set(units.map(unit => unit?.branch)).size === units.length && units.every(unit => unit && Object.keys(unit).sort().join() === "branch,head,path" && typeof unit.path === "string" && path.isAbsolute(unit.path) && path.normalize(unit.path) === unit.path && typeof unit.branch === "string" && fullOid(unit.head)) && units.some(unit => unit.path === candidate.path && unit.branch === candidate.branch && unit.head === candidate.head);
}

function workOwner(body) {
  const blocks = [...body.matchAll(/<!-- cave-work:v1:start -->\n([\s\S]*?)\n<!-- cave-work:v1:end -->/g)];
  if (blocks.length !== 1 || (body.match(/<!-- cave-work:v1:start -->/g) ?? []).length !== 1 || (body.match(/<!-- cave-work:v1:end -->/g) ?? []).length !== 1) fail("ownership-block-ambiguous", "Canonical ownership block is missing or ambiguous.");
  const fields = new Map();
  for (const line of blocks[0][1].split("\n")) {
    const field = line.match(/^([a-z][a-z-]*): (.*)$/);
    if (!field || fields.has(field[1])) fail("ownership-block-ambiguous", "Canonical ownership fields are malformed or duplicated.");
    fields.set(field[1], field[2]);
  }
  if (!fields.get("owner")) fail("ownership-unknown", "The current issue owner is unknown.");
  return fields.get("owner");
}

/** Owner dispositions are evidence, never an instruction or cleanup approval. */
export function proveOwnership(data, scope, candidate) {
  const terms = ownershipTerms(scope, candidate);
  if (data?.repository !== scope.repository || !Array.isArray(data.queries) || data.queries.length !== terms.length || !Array.isArray(data.issues) || !data.permissions) fail("ownership-coverage-unavailable", "Repository-scoped ownership discovery is unavailable.");
  const selected = new Set([scope.issue]);
  for (const term of terms) {
    const matches = data.queries.filter(query => query.term === term);
    const query = matches[0];
    if (matches.length !== 1 || query.incomplete_results !== false || !Number.isSafeInteger(query.total_count) || query.total_count < 0 || query.total_count > 1000 || !Array.isArray(query.numbers) || query.numbers.length !== query.total_count || new Set(query.numbers).size !== query.numbers.length || query.numbers.some(n => !Number.isSafeInteger(n) || n <= 0)) fail("ownership-search-incomplete", "Branch/path ownership search is incomplete or truncated.");
    for (const number of query.numbers) selected.add(number);
  }
  if (new Set(data.issues.map(value => value.issue?.number)).size !== data.issues.length || [...selected].some(number => !data.issues.some(value => value.issue?.number === number))) fail("ownership-issues-incomplete", "A discovered or explicitly referenced owning issue is missing.");
  const issues = [];
  const archiveRefs = new Set();
  for (const evidence of data.issues) {
    validateIssueEvidence(evidence, evidence.issue?.number, scope.repository);
    const owner = workOwner(evidence.issue.body);
    // A later unknown comment can contain an owner-held recovery disposition.
    // Require a fresh last owner release rather than interpreting prose away.
    // Pure typed machine receipts carry no owner disposition or authority.
    // Any extra prose/key, unknown author or mismatched unit remains semantic.
    const comments = evidence.comments.filter(comment => !bookkeeping(comment, data, candidate));
    const comment = comments.at(-1);
    const prefix = "<!-- cave-lifecycle-release:v1 -->\n\n";
    let release;
    try { if (comment?.body.startsWith(prefix)) release = JSON.parse(comment.body.slice(prefix.length)); }
    catch { /* Invalid owner records preserve below. */ }
    const author = comment?.user?.login;
    const permission = data.permissions[author];
    const ownerMatches = release && (owner === `${release.owner} / ${release.ownerSession}` || owner === `Codex thread ${release.ownerSession}` || (release.ownerIdentity === owner && ["maintain", "admin"].includes(permission)));
    if (!release || release.repository !== scope.repository || release.issue !== evidence.issue.number || !releasesUnit(release, candidate) || release.owner !== author || !ownerMatches || !["write", "maintain", "admin"].includes(permission) || typeof release.expiresAt !== "string" || !Number.isFinite(Date.parse(release.expiresAt)) || Date.parse(release.expiresAt) <= Date.now() || !Array.isArray(release.archiveRefs) || release.archiveRefs.some(ref => typeof ref !== "string" || !/^refs\/(heads|tags)\//.test(ref))) fail("owner-release-unverified", "A fresh exact-head owner-backed disposition is missing, expired or superseded.");
    for (const ref of release.archiveRefs) archiveRefs.add(ref);
    issues.push({ number: evidence.issue.number, state: evidence.issue.state, owner, bodyDigest: digestEvidence(evidence.issue.body), commentsDigest: digestEvidence(comments), releaseComment: comment.id, releaseDigest: digestEvidence(release), expiresAt: release.expiresAt });
  }
  return { authorizesDeletion: false, issues, archiveRefs: [...archiveRefs].sort() };
}

function validatePr(pr) {
  if (!Number.isSafeInteger(pr?.number) || pr.number <= 0 || !["open", "closed"].includes(pr.state) || typeof pr.draft !== "boolean" || !fullOid(pr.head?.sha) || typeof pr.head?.ref !== "string" || !(pr.head.repo === null || repoName(pr.head.repo?.full_name)) || !repoName(pr.base?.repo?.full_name) || typeof pr.base.ref !== "string") fail("pr-evidence-malformed", "A pull-request record is malformed.");
}

export function proveActivity(data, scope, candidate, remote) {
  const heads = [...new Set(remote.heads)].sort();
  if (data?.repository !== scope.repository || data.branch !== candidate.branch || !Array.isArray(data.heads) || data.heads.slice().sort().join() !== heads.join() || !Array.isArray(data.originPullRequests) || !Array.isArray(data.associations) || !Array.isArray(data.workflows)) fail("pr-coverage-unavailable", "Current PR, association or workflow coverage is unavailable.");
  const search = data.headSearch;
  if (!search || search.incomplete_results !== false || !Number.isSafeInteger(search.total_count) || search.total_count < 0 || search.total_count > 1000 || !Array.isArray(search.pullRequests) || search.pullRequests.length !== search.total_count) fail("pr-head-search-incomplete", "Exact-head cross-repository PR search is incomplete.");
  if (data.associations.length !== heads.length || new Set(data.associations.map(entry => entry.oid)).size !== heads.length || heads.some(oid => !data.associations.some(entry => entry.oid === oid && entry.complete === true && Array.isArray(entry.pullRequests)))) fail("pr-associations-incomplete", "Cross-repository commit association coverage is incomplete.");
  const snapshots = new Map();
  for (const records of [data.originPullRequests, search.pullRequests, ...data.associations.map(entry => entry.pullRequests), data.details ?? []]) {
    const identities = new Set();
    for (const pr of records) {
      validatePr(pr);
      const key = `${pr.base.repo.full_name.toLowerCase()}#${pr.number}`;
      if (identities.has(key)) fail("pr-coverage-duplicate", "Duplicate PR records cannot prove distinct search or pagination coverage.");
      identities.add(key);
      const signature = JSON.stringify([pr.state, pr.draft, pr.head.sha, pr.head.ref, pr.head.repo?.full_name ?? null, pr.base.ref, pr.merged_at ?? null]);
      if (snapshots.has(key) && snapshots.get(key) !== signature) fail("pr-snapshot-conflict", "A relevant PR changed between source snapshots; refresh the entire proof.");
      snapshots.set(key, signature);
    }
  }
  const prs = [...data.originPullRequests, ...search.pullRequests, ...data.associations.flatMap(entry => entry.pullRequests)];
  const bases = new Set([scope.repository, ...prs.map(pr => pr.base.repo.full_name)]);
  const matching = [];
  for (const pr of prs) {
    validatePr(pr);
    const relates = pr.head.ref === candidate.branch || heads.includes(pr.head.sha);
    if (relates && pr.head.repo === null) fail("pr-head-identity-unavailable", "A relevant PR head repository is unavailable.");
    if (relates && pr.head.repo.full_name.toLowerCase() === scope.repository.toLowerCase()) {
      if (pr.state === "open" || pr.draft) fail("pr-is-live", "An open or draft PR still owns this branch/head.");
      matching.push(pr.number);
    }
  }
  let mergedPr = null;
  if (!remote.redundantOnDefault) {
    const matches = (data.details ?? []).filter(pr => pr.head?.sha === candidate.head && heads.every(oid => oid === pr.head.sha));
    if (matches.length !== 1) fail("merged-head-unproven", "Non-ancestral tips require one exact current merged-PR detail.");
    const pr = matches[0]; validatePr(pr);
    if (pr.state !== "closed" || pr.draft || pr.merged !== true || typeof pr.merged_at !== "string" || !Number.isFinite(Date.parse(pr.merged_at)) || pr.base.ref !== remote.defaultRef.slice(11) || pr.base.repo.full_name !== scope.repository) fail("merged-head-unproven", "Merged-PR detail does not prove the exact retained tip and base.");
    mergedPr = { number: pr.number, head: pr.head.sha, base: pr.base.ref, mergedAt: pr.merged_at };
  }
  const expected = new Set();
  for (const repository of bases) for (const [filter, value] of [["branch", candidate.branch], ...heads.map(head => ["head_sha", head])]) for (const status of ["queued", "in_progress", "requested", "waiting", "pending"]) expected.add(JSON.stringify([repository, filter, value, status]));
  const observed = new Set();
  for (const query of data.workflows) {
    const key = JSON.stringify([query.repository, query.filter, query.value, query.status]);
    if (!expected.has(key) || observed.has(key) || !Number.isSafeInteger(query.total_count) || query.total_count < 0 || !Array.isArray(query.workflow_runs)) fail("workflow-evidence-malformed", "Workflow queries are missing, duplicated or out of scope.");
    observed.add(key);
    if (query.total_count !== 0 || query.workflow_runs.length !== 0) fail("workflow-active", "An active workflow still owns this branch or an audited tip.");
  }
  if (observed.size !== expected.size) fail("workflow-evidence-incomplete", "An exact branch/head/status workflow query is missing.");
  return { authorizesDeletion: false, matchingPrs: [...new Set(matching)].sort((a, b) => a - b), mergedPr, sourceDigest: digestEvidence(data) };
}

export function proveRuntime(data, scope, candidate) {
  if (data?.scope?.repository !== scope.repository || data.scope.path !== candidate.path || !Array.isArray(data.missingSources) || data.missingSources.length || !Array.isArray(data.claims) || !Array.isArray(data.sessions) || !data.surfaceClaims || Array.isArray(data.surfaceClaims) || !Array.isArray(data.processes) || !Number.isSafeInteger(data.processRecordsObserved) || data.processRecordsObserved <= 0) fail("runtime-coverage-unavailable", "Complete candidate-scoped claims, sessions, surface and process evidence is unavailable.");
  for (const claim of data.claims) {
    if (typeof claim.branch !== "string" || typeof claim.agent_id !== "string" || !["active", "expired"].includes(claim.state) || !Number.isSafeInteger(claim.acquired_at) || !Number.isSafeInteger(claim.expires_at) || !(claim.head === null || fullOid(claim.head))) fail("runtime-claims-malformed", "Claim evidence is malformed.");
    if (claim.branch === candidate.branch && claim.state === "active") fail("runtime-claim-active", "A live claim owns this branch.");
  }
  for (const session of data.sessions) {
    const within = typeof session.project_root === "string" && (session.project_root === candidate.path || session.project_root.startsWith(`${candidate.path}${path.sep}`));
    if (!within || typeof session.id !== "string" || !["queued", "running", "completed", "failed", "killed"].includes(session.status)) fail("runtime-session-scope-invalid", "Session evidence is malformed or was not scoped before retrieval.");
    if (!["completed", "failed", "killed"].includes(session.status)) fail("runtime-session-active", "A live session owns this worktree.");
  }
  for (const [key, value] of Object.entries(data.surfaceClaims)) {
    if (key.startsWith("_")) { if (typeof value !== "string") fail("surface-claims-malformed", "Surface claim metadata is malformed."); }
    else fail("surface-owner-active", "A repository surface claim remains active or unresolved.");
  }
  if (data.processes.length) fail("runtime-process-active", "A process still holds this worktree or its descendants.");
  return { authorizesDeletion: false, sourceDigest: digestEvidence(data), processRecordsObserved: data.processRecordsObserved };
}
