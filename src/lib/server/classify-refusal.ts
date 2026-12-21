/**
 * Why Cave or a runtime refused one action, from the facts Cave holds (#7104).
 *
 * A runtime reports what it refused (a change, a command, a path). Cave knows
 * the turn's access mode, the registered projects and this familiar's access
 * to each, and where its own private folder is. Together those say which way
 * on can work. The result names the project, never the path (#6356).
 */
import path from "node:path";
import type { RefusedAction, RefusedOperation, TurnRefusal } from "../chat-refusal.ts";
import { isPathWithinRoot, realpathNativeOrResolve } from "./canonical-path.ts";

/** One refusal as a runtime reported it, before Cave knows why. */
export type ReportedRefusal = {
  operation: RefusedOperation;
  /** The refused file or folder, absolute or relative to the turn's folder. */
  path?: string;
  /** The runtime's own sandbox refused it, not a permission Cave set. */
  bySandbox?: boolean;
};

export type RefusalContext = {
  permissionMode: "read" | "full";
  /** False for a runtime that never runs commands in Cave. */
  runsCommands: boolean;
  /** The turn's working folder. */
  cwd: string;
  /** Cave's home (~/.coven). Outside a registered project, it is private. */
  covenRoot: string;
  /** Every registered project, with this familiar's access to it. */
  projects: ReadonlyArray<{ id: string; name: string; root: string; access: "read" | "write" | null }>;
};

// Compare in the canonical form the runtime's folder uses: on macOS a root
// spelled /tmp or through a link is the same folder as its real path.
function deepestProject(projects: RefusalContext["projects"], target: string) {
  let best: { project: RefusalContext["projects"][number]; root: string } | null = null;
  for (const project of projects) {
    if (!project.root) continue;
    const root = realpathNativeOrResolve(project.root);
    if (!isPathWithinRoot(root, target)) continue;
    if (!best || root.length > best.root.length) best = { project, root };
  }
  return best?.project ?? null;
}

export function classifyRefusal(reported: ReportedRefusal, ctx: RefusalContext): RefusedAction {
  const operation = reported.operation;
  if (operation === "command" && !ctx.runsCommands) return { operation, reason: "no-commands" };
  const target = realpathNativeOrResolve(path.resolve(ctx.cwd, reported.path ?? "."));
  const project = deepestProject(ctx.projects, target);
  if (!project && isPathWithinRoot(realpathNativeOrResolve(ctx.covenRoot), target)) return { operation, reason: "private-folder" };
  const named = project ? { projectId: project.id, projectName: project.name } : {};
  if (reported.bySandbox) return { operation, reason: "runtime-sandbox", ...named };
  if (!project) return { operation, reason: "outside-projects" };
  if (ctx.permissionMode === "read" && operation !== "read") return { operation, reason: "explore", ...named };
  if (project.access === null) return { operation, reason: "no-access", ...named };
  if (operation !== "read" && project.access === "read") return { operation, reason: "read-only", ...named };
  return { operation, reason: "runtime-guard", ...named };
}

const MAX_TURN_ACTIONS = 4;

/** One refusal record for a turn: distinct actions, in the order they were refused. */
export function turnRefusal(
  runtime: string,
  reported: readonly ReportedRefusal[],
  ctx: RefusalContext,
  options: { ended: boolean },
): TurnRefusal | null {
  const actions: RefusedAction[] = [];
  const seen = new Set<string>();
  for (const entry of reported) {
    const action = classifyRefusal(entry, ctx);
    const key = `${action.operation}:${action.reason}:${action.projectId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    actions.push(action);
    if (actions.length >= MAX_TURN_ACTIONS) break;
  }
  return actions.length ? { runtime, actions, ended: options.ended } : null;
}

const CHANGE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);
const COMMAND_TOOLS = new Set(["Bash", "PowerShell"]);
const READ_TOOLS = new Set(["Read", "Glob", "Grep", "LS", "NotebookRead"]);
const WEB_TOOLS = new Set(["WebFetch", "WebSearch"]);

/** What Claude's `permission_denials` reports, without the inputs Cave doesn't need. */
export function claudeReportedRefusals(frame: unknown): ReportedRefusal[] {
  if (!frame || typeof frame !== "object") return [];
  const denials = (frame as { permission_denials?: unknown }).permission_denials;
  if (!Array.isArray(denials)) return [];
  const reported: ReportedRefusal[] = [];
  for (const value of denials.slice(0, 1000)) {
    if (!value || typeof value !== "object") continue;
    const { tool_name: tool, tool_input: input } = value as { tool_name?: unknown; tool_input?: unknown };
    if (typeof tool !== "string") continue;
    const fields = input && typeof input === "object" ? input as Record<string, unknown> : {};
    const filePath = [fields.file_path, fields.notebook_path, fields.path].find((entry): entry is string => typeof entry === "string" && entry.length > 0);
    if (CHANGE_TOOLS.has(tool)) reported.push(filePath ? { operation: "change", path: filePath } : { operation: "change" });
    else if (COMMAND_TOOLS.has(tool)) reported.push({ operation: "command" });
    else if (READ_TOOLS.has(tool)) reported.push(filePath ? { operation: "read", path: filePath } : { operation: "read" });
    else if (WEB_TOOLS.has(tool)) reported.push({ operation: "web" });
    else reported.push({ operation: "tool" });
  }
  return reported;
}
