import fs from "node:fs";
import path from "node:path";

import { loadProjects } from "@/lib/cave-projects";
import type { CaveProject } from "@/lib/cave-projects-types";
import {
  ProjectAccessDeniedError,
  assertProjectAccess,
  loadMobileWriteAccess,
  type ProjectPermissionSurface,
} from "@/lib/project-permissions";
import { MOBILE_ACCESS_HEADER } from "@/proxy-helpers";
import { isLocalOrigin } from "@/lib/server/local-origin";
import { resolveAllowedProjectPath } from "@/lib/server/project-paths";

function isWithinRoot(candidate: string, root: string): boolean {
  const relativePath = path.relative(root, candidate);
  return (
    relativePath === "" ||
    (
      !relativePath.startsWith("..") &&
      !path.isAbsolute(relativePath) &&
      !relativePath.split(path.sep).includes("..")
    )
  );
}

function projectRootForPath(value: string, projects: CaveProject[], resolve: (p: string) => string = path.resolve): CaveProject | null {
  const candidate = resolve(value);
  const matches = projects
    .map((project) => ({ project, root: resolve(project.root) }))
    .filter(({ root }) => isWithinRoot(candidate, root))
    .sort((a, b) => b.root.length - a.root.length);
  return matches[0]?.project ?? null;
}

/** Where a path really is: its real path, or, for one not yet made, its
 *  nearest existing folder's real path plus the rest. */
function realPathOrNearest(value: string): string {
  let current = path.resolve(value);
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(/* turbopackIgnore: true */ current), ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(value);
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

/** True when a path's real location is another project's, or no project's
 *  (#5795). A grant on project A was checked against the path as spelled,
 *  while the write followed a symlink: `A/link` into project B wrote B's file. */
function leadsOutOfProject(value: string, project: CaveProject, projects: CaveProject[]): boolean {
  return projectRootForPath(value, projects, realPathOrNearest)?.id !== project.id;
}

/**
 * Read-only surfaces the human operator may use WITHOUT a familiar context —
 * but only from a loopback origin (their own desktop), never the phone /
 * tailnet. Familiars still require a grant; write surfaces always require a
 * familiarId.
 */
const LOCAL_HUMAN_READ_SURFACES: ReadonlySet<ProjectPermissionSurface> = new Set([
  "file-browse",
  "file-read",
  "project-api",
]);

/**
 * True when this is the human operator reading (not a familiar, not a write).
 * Two shapes:
 *   - their own desktop on a loopback origin, for the read surfaces above;
 *   - the same human on their own phone — the native app sends the mobile header,
 *     and read fallbacks are remapped to surface "mobile"; non-read surfaces keep
 *     their fallback (e.g., file-write). The app only ever GETs to read. The
 *     request already
 *     cleared the server's front gate (token / same-origin / tailnet-trust) to
 *     reach this route, so a mobile GET is the trusted human; writes (POST) still
 *     fall through to the familiar requirement.
 */
function isHumanRead(req: Request | undefined, surface: ProjectPermissionSurface): boolean {
  if (!req) return false;
  if (isLocalOrigin(req) && LOCAL_HUMAN_READ_SURFACES.has(surface)) return true;
  if (surface === "mobile" && (req.method ?? "GET").toUpperCase() === "GET") return true;
  return false;
}

/**
 * True when this is the human operator WRITING from their own paired phone —
 * a verified-mobile request on the file-write surface — and the desktop has
 * opted in (`allowMobileFileWrites`, mutable only from loopback via
 * /api/mobile-permissions). Deliberately narrow:
 *   - only the `file-write` surface (shell stays familiar-gated);
 *   - only requests the proxy marked as the paired phone;
 *   - callers apply it only on the no-familiarId path of REGISTERED projects —
 *     familiar-scoped writes keep full grant enforcement, and unregistered
 *     paths (familiar workspaces, cwd) stay read-only from the phone.
 */
async function isHumanMobileWrite(
  req: Request | undefined,
  surface: ProjectPermissionSurface,
): Promise<boolean> {
  if (!req) return false;
  if (surface !== "file-write") return false;
  if (req.headers.get(MOBILE_ACCESS_HEADER) !== "1") return false;
  const { allowMobileFileWrites } = await loadMobileWriteAccess();
  return allowMobileFileWrites;
}

/**
 * Refuse a Git write from the paired phone unless the desktop allows the
 * phone's file edits (#5795). The changes route's revert, commit, push and
 * pull request, branch switch, worktree and checkpoint actions ignored the
 * opt-in that keeps the phone's saves off by default, so a phone that got 403
 * saving a file could delete it with Revert. One switch covers both, so off
 * keeps the phone read-only. Requests from the desktop pass.
 */
export async function assertMobileGitWriteAllowed(req: Request): Promise<void> {
  if (req.headers.get(MOBILE_ACCESS_HEADER) !== "1") return;
  if (await isHumanMobileWrite(req, "file-write")) return;
  throw new ProjectAccessDeniedError(
    "Git changes from the phone are disabled — enable “Allow file edits from phone” in desktop Settings",
  );
}

export async function assertProjectApiAccess(args: {
  familiarId: string | null | undefined;
  path: string | null | undefined;
  surface: ProjectPermissionSurface;
  request?: Request;
}): Promise<void> {
  const { surface } = args;
  const familiarId = args.familiarId?.trim();
  const requestedPath = args.path?.trim();
  if (!requestedPath) {
    throw new ProjectAccessDeniedError("missing project path for permission check");
  }
  const projects = await loadProjects();
  const project = projectRootForPath(requestedPath, projects);
  if (!project) {
    // Not a *registered* project — but the path may still be a legitimate read
    // target the traversal guard already permits: a familiar's own workspace
    // (~/.coven/workspaces/familiars/<id>), an openclaw research dir, or the cwd.
    // Let the human browse those (the Code tab surfaces familiar workspaces and
    // attaches the owning familiar's id as context, so we must NOT require its
    // absence here). isHumanRead is the real gate — only read surfaces
    // (file-browse/file-read/project-api on loopback, or a mobile GET) qualify;
    // writes use file-write, which isn't a human-read surface, so they still
    // fall through to the familiar requirement below.
    if (isHumanRead(args.request, surface) && resolveAllowedProjectPath(requestedPath)) {
      return;
    }
    throw new ProjectAccessDeniedError("project is not registered for permission checks");
  }
  if (!familiarId) {
    // The human (their own desktop, or their phone) may read a registered
    // project's files without a familiar. Familiars stay gated; writes still
    // need one — except the paired phone's own saves when the desktop has
    // opted in to mobile file writes.
    if (isHumanRead(args.request, surface)) {
      return;
    }
    if (await isHumanMobileWrite(args.request, surface)) {
      if (leadsOutOfProject(requestedPath, project, projects)) {
        throw new ProjectAccessDeniedError("this path leads outside its project");
      }
      return;
    }
    throw new ProjectAccessDeniedError("missing familiarId for project access");
  }
  if (leadsOutOfProject(requestedPath, project, projects)) {
    throw new ProjectAccessDeniedError("this path leads outside its project");
  }
  await assertProjectAccess({ familiarId }, project.id, surface);
}

/**
 * Which files the chat's git actions may take from a repository (#7104).
 * Throws when the chat's familiar has no such access to the project. Answers
 * whether a repository file lies outside the project's folder, or in another
 * project inside it that the familiar can't use. A folder that is no
 * project's was allowed before this is asked, and keeps the whole repository.
 */
export async function chatGitScope(args: {
  familiarId: string | null;
  projectRoot: string;
  repoRoot: string;
  surface: "file-read" | "file-write";
}): Promise<(relPath: string) => Promise<boolean>> {
  const roots = (await loadProjects())
    .map((project) => ({ id: project.id, root: realPathOrNearest(project.root) }))
    .sort((a, b) => b.root.length - a.root.length);
  const owner = (at: string) => roots.find(({ root }) => isWithinRoot(at, root));
  const project = owner(realPathOrNearest(args.projectRoot));
  if (!project) return async () => false;
  const { familiarId, surface } = args;
  if (familiarId) await assertProjectAccess({ familiarId }, project.id, surface);
  const repo = realPathOrNearest(args.repoRoot);
  const usable = new Map<string, Promise<boolean>>([[project.id, Promise.resolve(true)]]);
  return async (relPath) => {
    const at = path.join(/* turbopackIgnore: true */ repo, relPath);
    if (!isWithinRoot(at, project.root)) return true;
    const nearest = owner(at)!;
    if (!usable.has(nearest.id)) {
      usable.set(nearest.id, familiarId
        ? assertProjectAccess({ familiarId }, nearest.id, surface).then(() => true, () => false)
        : Promise.resolve(true));
    }
    return !(await usable.get(nearest.id));
  };
}

const MOBILE_READ_FALLBACK_SURFACES: ReadonlySet<ProjectPermissionSurface> = new Set([
  "file-browse",
  "file-read",
  "project-api",
]);

export function projectPermissionSurfaceForRequest(
  req: Request,
  fallback: ProjectPermissionSurface,
): ProjectPermissionSurface {
  if (
    req.headers.get(MOBILE_ACCESS_HEADER) === "1" &&
    MOBILE_READ_FALLBACK_SURFACES.has(fallback)
  ) {
    return "mobile";
  }
  return fallback;
}

export function projectAccessDeniedBody(error: ProjectAccessDeniedError) {
  return {
    body: { ok: false, error: error.message },
    status: error.status,
  };
}
