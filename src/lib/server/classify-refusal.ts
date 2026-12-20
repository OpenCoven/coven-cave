/**
 * Why Cave or a runtime refused one action, from the facts Cave holds (#7104).
 *
 * A runtime reports what it refused (a change, a command, a path). Cave knows
 * the turn's access mode, the registered projects and this familiar's access
 * to each, and where its own private folder is. Together those say which way
 * on can work. The result names the project, never the path (#6356).
 */
import path from "node:path";
import type { RefusedAction, RefusedOperation } from "../chat-refusal.ts";
import { isPathWithinRoot } from "./canonical-path.ts";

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

function deepestProject(projects: RefusalContext["projects"], target: string) {
  let best: RefusalContext["projects"][number] | null = null;
  for (const project of projects) {
    if (!project.root || !isPathWithinRoot(path.resolve(project.root), target)) continue;
    if (!best || path.resolve(project.root).length > path.resolve(best.root).length) best = project;
  }
  return best;
}

export function classifyRefusal(reported: ReportedRefusal, ctx: RefusalContext): RefusedAction {
  const operation = reported.operation;
  if (operation === "command" && !ctx.runsCommands) return { operation, reason: "no-commands" };
  const target = path.resolve(ctx.cwd, reported.path ?? ".");
  const project = deepestProject(ctx.projects, target);
  if (!project && isPathWithinRoot(path.resolve(ctx.covenRoot), target)) return { operation, reason: "private-folder" };
  const named = project ? { projectId: project.id, projectName: project.name } : {};
  if (reported.bySandbox) return { operation, reason: "runtime-sandbox", ...named };
  if (!project) return { operation, reason: "outside-projects" };
  if (ctx.permissionMode === "read" && operation !== "read") return { operation, reason: "explore", ...named };
  if (project.access === null) return { operation, reason: "no-access", ...named };
  if (operation !== "read" && project.access === "read") return { operation, reason: "read-only", ...named };
  return { operation, reason: "runtime-guard", ...named };
}
