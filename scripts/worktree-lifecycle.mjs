#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { inventory, LifecycleRefusal, refuse } from "./worktree-lifecycle/git.mjs";
import { start, finish, checkCompletion, validateOptions } from "./worktree-lifecycle/allocation.mjs";
import { readRegular } from "./worktree-lifecycle/local-proof.mjs";
import { plan } from "./worktree-lifecycle/plan.mjs";
import { apply } from "./worktree-lifecycle/retirement.mjs";
import { recoverPlan } from "./worktree-lifecycle/recovery.mjs";

function optionsFor(action, flags) {
  const boolean = new Set(action === "doctor" ? ["--json", "--offline"] : ["--json"]);
  const values = new Map(["issue", "owner", "session", "branch", "path", "exception", ...(action === "finish" ? ["disposition", "reason", "review-date"] : [])].map(key => [`--${key}`, key === "review-date" ? "reviewDate" : key]));
  const options = {};
  const seen = new Set();
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (seen.has(flag)) refuse("unsupported-option", "Duplicate lifecycle option.");
    seen.add(flag);
    if (boolean.has(flag)) options[flag.slice(2)] = true;
    else if ((action === "plan" && flag === "--scope" || ["apply", "recover"].includes(action) && flag === "--manifest") && typeof flags[i + 1] === "string" && !flags[i + 1].startsWith("--")) options.file = flags[++i];
    else if (action === "recover" && ["--owner", "--session"].includes(flag) && typeof flags[i + 1] === "string" && !flags[i + 1].startsWith("--")) options[flag.slice(2)] = flags[++i];
    else if (["start", "finish", "check"].includes(action) && values.has(flag) && typeof flags[i + 1] === "string" && !flags[i + 1].startsWith("--")) options[values.get(flag)] = flags[++i];
    else refuse("unsupported-option", "Unsupported lifecycle option or missing value.", "Use status --json or doctor --offline --json; start and finish require exact issue, owner, session, branch and path values.");
  }
  if (["plan", "apply", "recover"].includes(action) && !options.file) refuse("proposal-file-required", `${action} requires ${action === "plan" ? "--scope" : "--manifest"} with one bounded JSON file.`);
  if (["start", "finish", "check"].includes(action)) {
    for (const key of ["issue", "exception"]) {
      if (key === "exception" && options[key] === undefined) continue;
      if (!/^[1-9]\d*$/.test(options[key] ?? "")) refuse("invalid-unit-options", `${key} must be a positive integer.`);
      options[key] = Number(options[key]);
    }
    validateOptions(options);
  }
  return options;
}

export function status(root) {
  const state = inventory(root);
  return {
    schemaVersion: 1, ok: true, action: "status", observedAt: new Date().toISOString(),
    repository: { primary: state.primary, commonDir: state.commonDir },
    registrations: state.worktrees.length, localBranches: state.refs.length,
    budget: { limit: 28, remaining: Math.max(0, 28 - state.worktrees.length), exceeded: state.worktrees.length > 28 },
    worktrees: state.worktrees, refs: state.refs, authorizesDeletion: false,
    blockers: [], nextAction: "Use start for issue-owned allocation; plan a separately authorized retirement after completion.",
  };
}

export async function doctor(root, { offline = false } = {}) {
  const result = status(root);
  const planes = offline ? {
    local: { available: true, source: "scripts/local-maintenance-gate.mjs" },
    coven: { enforced: false, probed: false, source: "not-probed-offline" },
    github: { enforced: false, source: "repository-maintenance-plane-unimplemented" },
  } : (await import("./maintenance-gate.mjs")).repositoryMaintenanceCapabilities({ repoDir: root });
  return {
    ...result, action: "doctor", planes, automaticRetirement: false,
    boundary: { rawGitIntercepted: false, filesystemDeletionIntercepted: false, supportedInterface: "wt:lifecycle" },
    commands: ["status", "doctor", "start", "finish", "check", "plan", "apply", "recover"],
    integrations: { allocation: "wt:lifecycle start", completion: "check:worktree", disposition: "wt:lifecycle finish", prune: "proposal-guidance-only", sessionEndRetirement: false },
    productionEvidence: { scopedRuntimeAndAssociations: "requires-scoped-maintenance-evidence-v1", agentApprovalTransport: "unavailable", directTerminalConfirmation: true },
    blockers: [{ code: "automatic-maintenance-incomplete", message: "Full automatic retirement is unavailable; GitHub writer exclusion is not enforced." }],
    nextAction: "Use a current exact-unit manual cleanup authorization and the complete Branch Curator proof; preserve all uncertain units.",
  };
}

export async function execute(argv, root, adapters = {}) {
  let result;
  try {
    const [action = "status", ...flags] = argv;
    const options = optionsFor(action, flags);
    if (action === "status") result = status(root);
    else if (action === "doctor") result = await doctor(root, { offline: flags.includes("--offline") });
    else if (action === "start") result = await start(root, options, adapters);
    else if (action === "finish") result = await finish(root, options, adapters);
    else if (action === "check") result = checkCompletion(root, options);
    else if (["plan", "apply", "recover"].includes(action)) {
      const raw = readRegular(options.file).text;
      if (Buffer.byteLength(raw) > 16 * 1024 * 1024) refuse("proposal-file-too-large", "Proposal input exceeds the bounded JSON size.");
      let input;
      try { input = JSON.parse(raw); } catch { refuse("proposal-file-malformed", "Proposal input is not complete JSON."); }
      result = action === "plan" ? await plan(root, input, adapters) : action === "recover" ? await recoverPlan(root, input.manifest ?? input, options, adapters) : await apply(root, input.manifest ?? input, adapters);
    }
    else refuse("unsupported-action", `Unsupported lifecycle action: ${action}.`, "Use status, doctor, start, finish, plan or apply.");
    result = { blockers: [], nextAction: action === "start" ? "Continue coding in the exact allocated unit; record its disposition with finish." : "Retain this receipt; disposition is not deletion authority.", ...result };
  } catch (error) {
    result = {
      schemaVersion: 1, ok: false, authorizesDeletion: false,
      blockers: error instanceof LifecycleRefusal && error.blockers ? error.blockers : [{ code: error instanceof LifecycleRefusal ? error.code : "probe-failed", message: error instanceof LifecycleRefusal ? error.message : "Lifecycle probe failed; no action was authorized." }],
      nextAction: error.nextAction ?? "Inspect repository access and retry the read-only probe.",
      ...(error.partialState ? { partialState: error.partialState } : {}),
      ...(error.secondaryFailures ? { secondaryFailures: error.secondaryFailures } : {}),
    };
  }
  return result;
}

export async function main(argv = process.argv.slice(2), root = process.cwd()) {
  const result = await execute(argv, root);
  if (argv.includes("--json")) process.stdout.write(`${JSON.stringify(result)}\n`);
  else {
    process.stdout.write(result.manifest?.digest ? `Proposal ${result.manifest.digest}; expires ${result.manifest.expiresAt}.\n${JSON.stringify(result.manifest.candidates, null, 2)}\n` : result.ok ? result.path ? `${result.action}: ${JSON.stringify(result.path)} at ${result.head}.\n` : `${result.registrations} worktrees / 28; ${result.localBranches} local branches.\n` : "Lifecycle refused.\n");
    for (const blocker of result.blockers) process.stdout.write(`${blocker.code}: ${blocker.message}\n`);
    process.stdout.write(`${result.nextAction}\n`);
  }
  return result.ok ? 0 : 2;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main();
