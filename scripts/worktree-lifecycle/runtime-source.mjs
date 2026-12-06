import { defaultRunCoven } from "../maintenance-gate.mjs";
import { refuse } from "./git.mjs";

/**
 * Source contract, not an inventory reconstructed from private global lists.
 * Current released Coven lacks this command. Its absence is explicit; a
 * capable trusted producer must scope before returning any session metadata.
 * Tests substitute the external runner, never a production allow/bypass flag.
 */
export function readScopedRuntimeEvidence(root, repository, candidate, heads, { run = defaultRunCoven, progress = () => {} } = {}) {
  const command = args => { progress(); const result = run({ args, cwd: root }); progress(); return result; };
  const help = command(["maintenance", "--help"]);
  if (!help.ok || !/^\s+evidence\s/m.test(help.stdout ?? "")) return {
    available: false, missingSources: ["scoped-maintenance-evidence-v1"],
    nextAction: "Provide the scoped maintenance-evidence producer contract; preserve the unit. Do not fetch an unscoped session list.",
  };
  const tips = [...new Set(heads)].sort();
  const result = command(["maintenance", "evidence", "--repository", repository, "--worktree", candidate.path, "--branch", candidate.branch, ...tips.flatMap(head => ["--head", head]), "--json"]);
  if (!result.ok || typeof result.stdout !== "string" || Buffer.byteLength(result.stdout) > 16 * 1024 * 1024) refuse("scoped-evidence-unavailable", "Scoped runtime evidence producer failed or exceeded the bounded output limit.");
  let bundle;
  try { bundle = JSON.parse(result.stdout); }
  catch { refuse("scoped-evidence-malformed", "Scoped runtime evidence producer returned incomplete JSON."); }
  if (bundle?.schemaVersion !== 1 || bundle.scope?.repository !== repository || bundle.scope.path !== candidate.path || bundle.scope.branch !== candidate.branch || !Array.isArray(bundle.scope.heads) || bundle.scope.heads.slice().sort().join() !== tips.join() || typeof bundle.producer?.id !== "string" || !bundle.producer.id || typeof bundle.producer.version !== "string" || !bundle.producer.version) refuse("scoped-evidence-scope-mismatch", "Producer response was not bound to this exact repository/unit/tips and source identity.");
  return { available: true, missingSources: [], bundle, transport: { binary: result.binary ?? "coven", producer: bundle.producer } };
}
