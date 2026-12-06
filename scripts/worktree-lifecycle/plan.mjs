import { inventory, refuse, LifecycleRefusal } from "./git.mjs";
import { createGithub } from "./github.mjs";
import { collectLocalEvidence } from "./local-proof.mjs";
import { collectRemoteEvidence } from "./remote-proof.mjs";
import { proveOwnership, proveActivity, proveRuntime } from "./evidence.mjs";
import { readScopedRuntimeEvidence } from "./runtime-source.mjs";
import { makeManifest } from "./manifest.mjs";

// Every source is read independently. Missing coverage remains a named blocker,
// while the proposal still includes the evidence that was actually obtained.
export async function plan(root, scope, { github, runtime = readScopedRuntimeEvidence, progress = () => {}, local = collectLocalEvidence } = {}) {
  const state = inventory(root);
  github ??= createGithub(root, { progress });
  const actor = await github.actor();
  if (actor.login !== scope.owner || !["write", "maintain", "admin"].includes(actor.permission)) refuse("plan-actor-mismatch", "The plan owner must be the current repository writer.");
  const bound = { ...scope, repository: github.repository, commonDir: state.commonDir, primary: state.primary };
  // Validate all caller scope before contacting candidate-specific sources.
  makeManifest(bound, scope.candidates?.map(() => ({})) ?? []);
  const proofs = [], blockers = [];
  for (const candidate of scope.candidates) {
    const proof = { path: candidate.path, blockers: [] };
    async function stage(name, collect) {
      try { progress(); proof[name] = await collect(); progress(); return proof[name]; }
      catch (error) {
        if (error instanceof LifecycleRefusal && ["maintenance-lease-lost", "manifest-expired", "authorization-invalid"].includes(error.code)) throw error;
        // Unknown programming/transport failures also preserve the unit, but do
        // not serialize exception text that may contain private source output.
        const trusted = error instanceof LifecycleRefusal;
        const blocker = { path: candidate.path, stage: name, code: trusted ? error.code : "evidence-source-failed", message: trusted ? error.message : "Required evidence source failed.", nextAction: trusted ? error.nextAction : "Inspect the scoped source failure and regenerate the proposal." };
        proof.blockers.push(blocker); blockers.push(blocker); return null;
      }
    }
    const localProof = await stage("local", () => local(root, candidate, { progress }));
    const ownership = await stage("ownership", async () => proveOwnership(await github.ownership(bound, candidate), bound, candidate));
    const remote = await stage("remote", () => {
      if (!localProof || !ownership) refuse("retention-prerequisite-missing", "Local recovery roots and owner-approved retention scope must be proved first.");
      return collectRemoteEvidence(root, { ...candidate, recoveryOids: localProof.recoveryOids }, { archiveRefs: ownership.archiveRefs, progress });
    });
    const heads = [...new Set([candidate.head, ...(remote?.remoteCandidateOid ? [remote.remoteCandidateOid] : [])])].sort();
    let bundle = null;
    await stage("runtime", async () => {
      const source = await runtime(root, bound.repository, candidate, heads, { progress });
      if (!source.available) refuse("scoped-evidence-unavailable", "The installed producer cannot supply complete candidate-scoped runtime evidence.", source.nextAction);
      bundle = source.bundle;
      return { ...proveRuntime(bundle.runtime, bound, candidate), transport: source.transport };
    });
    await stage("activity", async () => {
      const observed = { ...remote, heads };
      const result = proveActivity(await github.activity(candidate, observed, bundle), bound, candidate, observed);
      if (!remote) refuse("retention-prerequisite-missing", "Fresh remote retention is required alongside PR evidence.");
      return result;
    });
    proofs.push(proof);
  }
  return { schemaVersion: 1, ok: blockers.length === 0, manifest: makeManifest(bound, proofs), blockers, nextAction: blockers.length ? "Resolve the named blockers and regenerate the exact-unit proposal." : "Review the exact proposal before requesting current bounded cleanup authorization." };
}
