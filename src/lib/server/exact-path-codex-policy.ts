import { readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { parse } from "smol-toml";
import type { ExactPathGrant } from "../runtime-path-grants.ts";
import { RuntimePathGrantError } from "../runtime-path-grants.ts";

import { policyArguments } from "./exact-path-policy-probe.ts";
export function assertProfileConfigCompatible(text: string) {
  let data: Record<string, unknown>;
  try { data = parse(text); } catch { throw new RuntimePathGrantError("The Codex configuration could not be verified."); }
  function legacy(record: Record<string, unknown>): boolean {
    return Object.entries(record).some(([key, value]) => key === "sandbox_mode" || key === "sandbox_workspace_write" ||
      (value !== null && typeof value === "object" && !Array.isArray(value) && legacy(value as Record<string, unknown>)));
  }
  if (legacy(data)) throw new RuntimePathGrantError("Codex legacy sandbox settings conflict with exact-path policies. Have the runtime operator select a compatible managed policy.");
  // Do not replace an operator's chosen profile or merge with a profile that
  // might contain broader roots. Managed requirements still constrain Codex.
  if (data.default_permissions !== undefined || data.permissions !== undefined) {
    throw new RuntimePathGrantError("An existing Codex permissions profile needs operator integration before exact-path grants can run.");
  }
}

export async function checkCodexProfileConfig(cwd: string, env: NodeJS.ProcessEnv) {
  const home = homedir();
  const files = new Set([path.join(/* turbopackIgnore: true */ env.CODEX_HOME || path.join(/* turbopackIgnore: true */ home, ".codex"), "config.toml"), "/etc/codex/config.toml"]);
  for (let current = cwd; ; current = path.dirname(current)) {
    files.add(path.join(/* turbopackIgnore: true */ current, ".codex", "config.toml"));
    if (current === path.dirname(current)) break;
  }
  for (const file of files) {
    try { assertProfileConfigCompatible(await readFile(/* turbopackIgnore: true */ file, "utf8")); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new RuntimePathGrantError(error instanceof RuntimePathGrantError ? error.message : "Codex configuration access could not be verified.");
    }
  }
}

function contains(root: string, target: string) {
  const relative = path.relative(/* turbopackIgnore: true */ root, target);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}
export function buildExactPathCodexPolicy(input: {
  version: string | null; configSupported: boolean; primaryRoot: string; homeRoot?: string;
  roots: readonly ExactPathGrant[]; paths: readonly ExactPathGrant[];
  readOnly: boolean; protectedRoots: readonly string[];
}) {
  // This is only eligibility. The mandatory native probe establishes whether
  // the exact compiler and managed configuration actually enforce the policy.
  const version = /^0\.(\d+)\.(\d+)$/.exec(input.version ?? "");
  if (!version || Number(version[1]) < 138 || Number(version[1]) > 170 || !input.configSupported || process.platform === "win32") {
    throw new RuntimePathGrantError("Exact-path grants are unsupported by this runtime. Select a compatible local Codex runtime with native permission profiles.");
  }
  const filesystem: Record<string, "read" | "write" | "deny"> = { ":root": "deny", ":minimal": "read" };
  const roots = [{ path: input.primaryRoot, access: "write" as const }, ...input.roots];
  for (const entry of [...roots, ...input.paths]) {
    if (!path.isAbsolute(entry.path) || (entry.path === homedir() || entry.path === input.homeRoot) || entry.path === path.parse(entry.path).root || /[\n\r\0*?\[\]]/.test(entry.path)) {
      throw new RuntimePathGrantError("An exact-path policy contains an unsupported or unbounded path.");
    }
    const effectiveAccess = input.readOnly ? "read" : entry.access;
    if (effectiveAccess === "write" && entry.path.split(path.sep).some(segment => [".git", ".agents", ".codex", ".aws"].includes(segment))) {
      throw new RuntimePathGrantError("A writable runtime grant overlaps protected workspace metadata.");
    }
    if (input.protectedRoots.some(protectedRoot => contains(protectedRoot, entry.path) || (effectiveAccess === "write" && contains(entry.path, protectedRoot)))) {
      throw new RuntimePathGrantError("A runtime grant overlaps protected Cave state.");
    }
    filesystem[entry.path] = effectiveAccess;
  }
  // Reapply the workspace's protected metadata rules to explicit directory
  // roots too, since absolute rules are more specific than :workspace_roots.
  for (const entry of roots) for (const name of [".git", ".agents", ".codex", ".aws"]) {
    filesystem[path.join(/* turbopackIgnore: true */ entry.path, name)] = "read";
  }
  for (const protectedRoot of input.protectedRoots) filesystem[protectedRoot] = "deny";
  return { filesystem, args: policyArguments(filesystem, input.readOnly) };
}

export async function canonicalPolicyRoots(roots: readonly ExactPathGrant[]): Promise<ExactPathGrant[]> {
  return Promise.all(roots.map(async entry => ({ ...entry, path: await realpath(/* turbopackIgnore: true */ entry.path) })));
}
