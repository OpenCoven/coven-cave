import { git, oneLine, proofGitOptions, refuse } from "./git.mjs";

export function collectRemoteEvidence(root, candidate, { archiveRefs = [], progress = () => {} } = {}) {
  const options = proofGitOptions();
  const exact = args => { progress(); return git(root, args, options); };
  const width = candidate.head?.length;
  if (![40, 64].includes(width)) refuse("remote-proof-head-invalid", "Candidate HEAD is not a full object ID.");
  const oidPattern = new RegExp(`^[a-f0-9]{${width}}$`);
  const fetchUrl = oneLine(exact(["remote", "get-url", "origin"]));
  const pushUrls = exact(["remote", "get-url", "--push", "--all", "origin"]);
  if (pushUrls !== `${fetchUrl}\n` || /:\/\/[^/]*@|[?#]/.test(fetchUrl)) refuse("remote-destination-mismatch", "Origin fetch/push destinations differ or cannot be safely recorded.");
  const headAdvertisement = exact(["ls-remote", "--symref", "origin", "HEAD"]);
  const defaultLines = headAdvertisement.trimEnd().split("\n");
  const symbolic = defaultLines[0]?.match(/^ref: (refs\/heads\/[^\t]+)\tHEAD$/);
  const headLine = defaultLines[1]?.split("\t");
  if (defaultLines.length !== 2 || !symbolic || !oidPattern.test(headLine?.[0] ?? "") || headLine?.[1] !== "HEAD") refuse("remote-default-incomplete", "Remote default-branch advertisement is incomplete.");
  const defaultRef = symbolic[1], baseOid = headLine[0];
  const candidateRef = `refs/heads/${candidate.branch}`;
  exact(["check-ref-format", candidateRef]);
  if ([defaultRef, "refs/heads/main", "refs/heads/master", "refs/heads/__dolt_remote_info__"].includes(candidateRef)) refuse("remote-ref-protected", "Candidate is the live default or a protected/tool-owned ref.");
  if (!Array.isArray(archiveRefs) || archiveRefs.length > 64 || new Set(archiveRefs).size !== archiveRefs.length) refuse("archive-scope-invalid", "Archive scope is malformed or exceeds the bounded proof limit.");
  const sources = [];
  function advertised(ref, optional = false) {
    exact(["check-ref-format", ref]);
    const output = exact(["ls-remote", "origin", ref, ...(ref.startsWith("refs/tags/") ? [`${ref}^{}`] : [])]);
    if (output === "" && optional) return null;
    if (!output.endsWith("\n")) refuse("remote-advertisement-incomplete", "Exact remote source advertisement is missing or incomplete.");
    const lines = output.slice(0, -1).split("\n").map(line => line.split("\t"));
    if (lines.length > 2 || lines.some(([oid, name, extra]) => !oidPattern.test(oid) || extra || ![ref, `${ref}^{}`].includes(name)) || new Set(lines.map(line => line[1])).size !== lines.length) refuse("remote-advertisement-malformed", "Exact remote source advertisement is malformed.");
    const entry = lines.find(line => line[1] === ref);
    const peeled = lines.find(line => line[1] === `${ref}^{}`);
    if (!entry || (peeled && !ref.startsWith("refs/tags/"))) refuse("remote-source-missing", "Required exact source is not advertised.");
    return { ref, oid: entry[0], peeled: peeled?.[0] ?? null, advertisement: output };
  }
  function fetchSource(source) {
    exact(["fetch", "--quiet", "--no-prune", "--no-tags", "--no-auto-maintenance", "--no-write-fetch-head", "--no-recurse-submodules", "--refmap=", "origin", source.ref]);
    const commit = oneLine(exact(["rev-parse", "--verify", `${source.oid}^{commit}`]));
    if (!oidPattern.test(commit) || (source.peeled && source.peeled !== commit)) refuse("remote-source-object-mismatch", "Fetched source does not match its advertised commit.");
    const current = advertised(source.ref);
    if (current.advertisement !== source.advertisement) refuse("remote-source-drift", "Remote retention source changed during refresh.");
    return { ...source, commit };
  }
  const base = advertised(defaultRef);
  if (base.oid !== baseOid) refuse("remote-default-drift", "Remote default changed during proof.");
  sources.push(fetchSource(base));
  const remoteCandidate = advertised(candidateRef, true);
  if (remoteCandidate) fetchSource(remoteCandidate);
  for (const ref of archiveRefs) {
    if (!/^refs\/(heads|tags)\//.test(ref) || ref === candidateRef || ref === defaultRef) refuse("archive-source-invalid", "Archive source is not a distinct owner-approved branch or tag.");
    sources.push(fetchSource(advertised(ref)));
  }
  const roots = [...new Set([candidate.head, ...(candidate.recoveryOids ?? []), ...(remoteCandidate ? [remoteCandidate.oid] : [])])].sort();
  if (roots.length > 100_000) refuse("recovery-proof-too-large", "Recovery root set exceeds the bounded proof limit.");
  let redundantOnDefault = true;
  for (const oid of roots) {
    if (!oidPattern.test(oid) || oneLine(exact(["cat-file", "-t", oid])) !== "commit") refuse("recovery-object-not-commit", "Recovery root is invalid or needs exact-object retention.");
    progress();
    const onDefault = git(root, ["merge-base", "--is-ancestor", oid, baseOid], { ...options, optional: true }) !== null;
    if (!onDefault && !sources.slice(1).some(source => {
      progress();
      return git(root, ["merge-base", "--is-ancestor", oid, source.commit], { ...options, optional: true }) !== null;
    })) refuse("unique-recovery-root", "A current tip or recovery root is not retained on the fresh default or an authorized remote archive.");
    if ([candidate.head, remoteCandidate?.oid].includes(oid) && !onDefault) redundantOnDefault = false;
  }
  for (const source of sources) if (advertised(source.ref).advertisement !== source.advertisement) refuse("remote-source-drift", "Remote source changed before proof completion.");
  const nowCandidate = advertised(candidateRef, true);
  if (nowCandidate?.oid !== remoteCandidate?.oid || exact(["ls-remote", "--symref", "origin", "HEAD"]) !== headAdvertisement || oneLine(exact(["remote", "get-url", "origin"])) !== fetchUrl || exact(["remote", "get-url", "--push", "--all", "origin"]) !== pushUrls) refuse("remote-destination-drift", "Candidate, default or remote destination changed during proof.");
  return { schemaVersion: 1, authorizesDeletion: false, origin: fetchUrl, defaultRef, baseOid, candidateRef, remoteCandidateOid: remoteCandidate?.oid ?? null, recoveryOids: roots, redundantOnDefault, sources };
}
