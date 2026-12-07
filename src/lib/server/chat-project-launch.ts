import path from "node:path";
import fs from "node:fs";

import type { CaveProject } from "../cave-projects-types.ts";
import type { ProjectPermissionSurface } from "../project-access-levels.ts";
import type { SessionOrigin } from "../types.ts";
import { realpathNativeOrResolve } from "./canonical-path.ts";

import {
  isProjectlessGenerationOrigin,
  PROJECTLESS_GENERATION_ORIGINS,
} from "../chat-origins.ts";
export { isProjectlessGenerationOrigin, PROJECTLESS_GENERATION_ORIGINS };

function isInsideRoot(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return (
    rel === "" ||
    (
      rel !== ".." &&
      !rel.startsWith(".." + path.sep) &&
      !path.isAbsolute(rel) &&
      !rel.split(path.sep).includes("..")
    )
  );
}

export type ProjectlessGenerationLaunchInput = {
  origin: SessionOrigin | null | undefined;
  /** True when the request named a project root of its own. */
  hasRequestedProjectRoot: boolean;
  sshRuntime: boolean;
  /** Remote home directory used for the ssh generation runtime. */
  sshHome: string;
  /**
   * Resume root recovered from the conversation's persisted runtime or, for a
   * daemon-spawned thread, from the daemon's session list.
   */
  resumeCwd?: string;
  /**
   * `resumeCwd` with symlinks resolved, or undefined when it could not be
   * resolved. The containment test below MUST run on this rather than on the
   * raw string: the spawn later realpaths the root and enforces only "inside
   * $HOME", so a symlink planted in the familiar's own workspace — which the
   * familiar can write to — would otherwise pass a lexical check here and land
   * the run in a different project entirely, with the gate skipped.
   */
  resumeCwdResolved?: string;
  /** Already symlink-resolved by resolveFamiliarWorkspace. */
  familiarWorkspace?: string;
  /**
   * Whether the resume root maps to a REGISTERED project.
   *
   * The workspace exemption below rests on the premise that a familiar's
   * workspace is not a registered project and so carries no grant to check.
   * Nothing enforced that premise: a user may register a project whose root
   * lives under `~/.coven/workspaces/familiars/<id>/`, and for such a root the
   * exemption applied to a genuinely registered project — the same bypass shape
   * cave-o3nq7 closed, narrowed to projects inside a familiar workspace.
   *
   * The caller resolves this (it owns the project registry); the decision stays
   * pure. Undefined reads as "not registered", which preserves the exemption
   * for callers that cannot answer — the containment test still has to pass
   * first, so this never widens the exemption beyond the workspace. (cave-g8fqc)
   */
  resumeCwdIsRegisteredProject?: boolean;
};

export type ProjectlessGenerationLaunchDecision =
  /** Auth-free: the familiar's own workspace (or its ssh equivalent). */
  | { kind: "workspace"; root: string }
  /** A hidden generation with no safe workspace to fall back to. */
  | { kind: "unavailable" }
  /** Must pass authorizeChatProjectLaunch like any other root. */
  | { kind: "gated" };

/**
 * Decide whether a hidden generation may skip the project launch gate.
 *
 * A hidden generation is exempt because it runs in the familiar's OWN
 * workspace, which is not a registered project and carries no grant to check.
 * That exemption never extended to a resume root: the conversation runtime and
 * the daemon session list (cave-yjnr) both name real project directories, and
 * the daemon's list is global — it is not scoped to the requesting familiar,
 * and its rows carry no familiar id to scope it by. Adopting one unchecked let
 * a caller name any session's id with a hidden origin and be launched in that
 * session's project without holding a grant for it (cave-o3nq7).
 *
 * So a resume root is gated exactly like the typed-chat path already gates it,
 * unless it resolves inside the familiar's own workspace — the multi-turn
 * canvas case, where turn 1 legitimately ran auth-free in that workspace and
 * persisted it as the conversation runtime.
 *
 * That last exemption is further narrowed to roots that are not REGISTERED
 * projects (cave-g8fqc). "A workspace carries no grant to check" is a premise,
 * not a guarantee: a user can register a project whose root lives under the
 * workspace, and the exemption then applied to a real project — letting a
 * hidden turn 2 skip re-authorization on it, and a turn 1 naming a daemon
 * session rooted there launch with no grant at all.
 */
export function projectlessGenerationLaunch(
  input: ProjectlessGenerationLaunchInput,
): ProjectlessGenerationLaunchDecision {
  if (input.hasRequestedProjectRoot) return { kind: "gated" };
  if (!isProjectlessGenerationOrigin(input.origin)) return { kind: "gated" };
  if (input.sshRuntime) return { kind: "workspace", root: input.sshHome };

  const workspace = input.familiarWorkspace?.trim();
  const resume = input.resumeCwd?.trim();
  if (!resume) {
    return workspace ? { kind: "workspace", root: workspace } : { kind: "unavailable" };
  }
  // A resume root that would not resolve is gated rather than dropped back to
  // the workspace: falling back would hand an auth-free run to a caller who
  // named an unresolvable root.
  const resolved = input.resumeCwdResolved?.trim();
  if (!resolved) return { kind: "gated" };
  // Containment alone is not enough. The exemption describes an UNREGISTERED
  // workspace directory; a registered project that happens to sit inside the
  // workspace has a grant to check, so it is gated like any other project
  // root (cave-g8fqc).
  if (workspace && isInsideRoot(workspace, resolved) && !input.resumeCwdIsRegisteredProject) {
    return { kind: "workspace", root: resolved };
  }
  return { kind: "gated" };
}

export type ChatProjectLaunchErrorCode =
  | "project_root_required"
  | "project_root_unavailable"
  | "project_root_not_directory"
  | "project_root_invalid"
  | "project_not_registered"
  | "project_access_denied"
  | "project_root_unconfirmed"
  | "project_root_moved";

/** Shown when a familiar's grant on the chat's project is gone. */
export const PROJECT_ACCESS_REVOKED_MESSAGE =
  "This familiar no longer has access to that project. Choose another project.";

export class ChatProjectLaunchError extends Error {
  readonly code: ChatProjectLaunchErrorCode;
  readonly status: 400 | 403 | 409;
  /** The registered project the server refused, when it resolved one. */
  readonly projectId?: string;

  constructor(
    code: ChatProjectLaunchErrorCode,
    status: 400 | 403 | 409,
    message: string,
    projectId?: string,
  ) {
    super(message);
    this.name = "ChatProjectLaunchError";
    this.code = code;
    this.status = status;
    if (projectId) this.projectId = projectId;
  }
}

/**
 * The JSON body a route returns for a launch refusal. Only an unconfirmed
 * folder names its project: Chat and Board then offer Confirm folder for that
 * exact project, through the same human ceremony settings uses (#6560).
 */
export function chatProjectLaunchRefusalBody(error: ChatProjectLaunchError): {
  ok: false;
  error: string;
  code: ChatProjectLaunchErrorCode;
  projectId?: string;
} {
  return {
    ok: false,
    error: error.message,
    code: error.code,
    ...(error.code === "project_root_unconfirmed" && error.projectId
      ? { projectId: error.projectId }
      : {}),
  };
}

/** A unique registration for the actor's exact directory uses normal project authorization. */
export function exactFamiliarWorkspaceProject<T extends { root: string }>(
  workspace: string,
  projects: readonly T[],
): T | undefined {
  const matches = projects.filter(project => realpathNativeOrResolve(project.root) === workspace);
  return matches.length === 1 ? matches[0] : undefined;
}

/** An untagged chat runs only in its actor's workspace. A project that
 * overlaps that directory must go through the ordinary project grant checks. */
export function assertUntaggedWorkspace(
  workspace: string,
  projects: readonly { id?: string; root: string; rootRealpath?: string | null }[],
  authorizedExactId?: string,
): void {
  const root = realpathNativeOrResolve(workspace);
  const conflicts = projects.some(project => {
    if (authorizedExactId && project.id === authorizedExactId) return false;
    // A grant on this exact directory already bounds the turn inside a larger
    // registered parent. Other registrations inside the directory still overlap.
    return [realpathNativeOrResolve(project.root), project.rootRealpath].some(folder =>
      folder && (isInsideRoot(root, folder) || (!authorizedExactId && isInsideRoot(folder, root))));
  });
  if (root !== workspace || conflicts) {
    throw new ChatProjectLaunchError("project_access_denied", 403, "The familiar workspace overlaps a registered project. Select the project to continue.");
  }
}

export type ChatProjectLaunchDeps = {
  validateProjectRoot(
    root: string,
  ): { ok: true; root: string } | { ok: false; error: string };
  resolveProjectId(requestedRoot: string, resolvedRoot: string): string | null;
  isProjectRegistered(projectId: string): boolean;
  hasProjectAccess(
    familiarId: string,
    projectId: string,
    surface: ProjectPermissionSurface,
  ): Promise<boolean>;
  /**
   * The registered project's name and the folder a person pinned it to
   * (#6215), or a null pin when no one has confirmed its folder yet.
   */
  projectRootPin(projectId: string): { name: string; pin: string | null; root?: string };
};

/** {@link ChatProjectLaunchDeps.projectRootPin} over one registry snapshot. */
export function projectRootPinIn(
  projects: readonly Pick<CaveProject, "id" | "name" | "root" | "rootRealpath">[],
): ChatProjectLaunchDeps["projectRootPin"] {
  return (projectId) => {
    const project = projects.find((entry) => entry.id === projectId);
    return {
      name: project?.name.trim() || "This project",
      pin: project?.rootRealpath?.trim() || null,
      root: project?.root,
    };
  };
}

export type ChatProjectLaunchInput = {
  familiarId: string;
  projectRoot: string | null | undefined;
  surface: ProjectPermissionSurface;
  /** Server-owned project association for an exact Board worktree handoff. */
  projectIdOverride?: string | null;
};

function validationError(error: string): ChatProjectLaunchError {
  if (error === "root does not exist") {
    return new ChatProjectLaunchError(
      "project_root_unavailable",
      400,
      "That project folder no longer exists. Choose another project before starting chat.",
    );
  }
  if (error === "root must be a directory") {
    return new ChatProjectLaunchError(
      "project_root_not_directory",
      400,
      "That project root is not a directory. Choose another project before starting chat.",
    );
  }
  return new ChatProjectLaunchError("project_root_invalid", 400, error);
}

/**
 * Fail-closed launch boundary shared by typed and voice Chat.
 *
 * Callers inject the repository-specific root, registry, and permission
 * adapters. Keeping the sequencing pure makes it directly testable and
 * guarantees no route can mint/queue/spawn before every check passes.
 *
 * The last check pins the directory (#6215). Validation follows symlinks, so
 * a familiar that can write to a registered root's parent could swap the
 * folder for a symlink, and the project's grant would follow it anywhere. The
 * launch root must resolve inside the folder a person registered or confirmed.
 * A `.worktrees/` checkout or Board task worktree sits inside it, so both
 * follow the pin. The pin is never re-resolved here: that would follow the
 * swapped symlink too. Both sides are compared in on-disk letter case, as the
 * pin is stored (#6216). The grant is checked first, so a familiar without
 * one learns nothing about the folder.
 */
export async function authorizeChatProjectLaunch(
  deps: ChatProjectLaunchDeps,
  input: ChatProjectLaunchInput,
): Promise<{ root: string; projectId: string }> {
  const requestedRoot = input.projectRoot?.trim();
  if (!requestedRoot) {
    throw new ChatProjectLaunchError(
      "project_root_required",
      400,
      "Choose a project this familiar can access before starting chat.",
    );
  }

  const validated = deps.validateProjectRoot(requestedRoot);
  if (!validated.ok) throw validationError(validated.error);

  const projectId =
    input.projectIdOverride?.trim() ||
    deps.resolveProjectId(requestedRoot, validated.root);
  if (
    !projectId ||
    projectId.startsWith("unregistered:") ||
    !deps.isProjectRegistered(projectId)
  ) {
    throw new ChatProjectLaunchError(
      "project_not_registered",
      400,
      "Choose a registered project before starting chat.",
    );
  }

  const allowed = await deps.hasProjectAccess(input.familiarId, projectId, input.surface);
  if (!allowed) {
    throw new ChatProjectLaunchError("project_access_denied", 403, PROJECT_ACCESS_REVOKED_MESSAGE);
  }

  const { name, pin, root: registeredRoot } = deps.projectRootPin(projectId);
  if (!pin) {
    throw new ChatProjectLaunchError(
      "project_root_unconfirmed",
      409,
      `Confirm ${name}’s folder in project settings before starting chat. Projects added before folder pinning need this once.`,
      projectId,
    );
  }
  // Compare the registered folder itself by equality. Containment is only
  // appropriate for a worktree under an unchanged registered folder.
  let registeredMatches = true;
  if (registeredRoot) {
    try {
      registeredMatches = fs.realpathSync.native(/* turbopackIgnore: true */ registeredRoot) === pin;
    } catch {
      registeredMatches = false;
    }
  }
  const launchRoot = realpathNativeOrResolve(validated.root);
  if (!registeredMatches || !isInsideRoot(pin, launchRoot)) {
    throw new ChatProjectLaunchError(
      "project_root_moved",
      409,
      `${name}’s folder now resolves somewhere else, so chat won’t start there. If you moved it on purpose, confirm the folder in project settings.`,
    );
  }

  return {
    root: launchRoot,
    projectId,
  };
}
