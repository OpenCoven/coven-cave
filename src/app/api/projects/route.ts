import { NextResponse } from "next/server";

import { familiarWorkspaceProjects, projectsIncludingFamiliarWorkspace } from "@/lib/server/familiar-workspace-projects";
import { canonicalPathForOverlap, cavePrivateStatePath, overlapsCavePrivateState } from "@/lib/cave-private-state";
import { createProject } from "@/lib/cave-projects";
import { normalizeGitHubRepoUrl } from "@/lib/github-repo-link";
import {
  PROJECT_ROOT_OUTSIDE_ALLOWED_WORKSPACE_CODE,
  PROJECT_ROOT_OUTSIDE_ALLOWED_WORKSPACE_ERROR,
} from "@/lib/project-root-guidance";
import { listAccessibleProjects } from "@/lib/project-permissions";
import { rejectNonLocalRequest } from "@/lib/server/api-security";
import { isValidFamiliarId } from "@/lib/server/familiar-id";
import {
  isAllowedNewProjectRoot,
  validateCaveProjectRoot,
  validateCaveProjectRootAsync,
} from "@/lib/server/project-paths";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const searchParams = new URL(req.url).searchParams;
  const familiarId = searchParams.get("familiarId")?.trim() || null;
  const launchableOnly = searchParams.get("launchable") === "1";
  if (familiarId && !isValidFamiliarId(familiarId)) {
    return NextResponse.json({ ok: false, error: "invalid familiar id" }, { status: 400 });
  }
  const projects = familiarId ? await projectsIncludingFamiliarWorkspace(familiarId) : await familiarWorkspaceProjects();
  if (!familiarId && !launchableOnly) return NextResponse.json({ ok: true, projects });
  const accessibleProjects = familiarId
    ? await listAccessibleProjects(projects, familiarId)
    : projects.map((project) => ({ project, access: undefined }));
  const validatedProjects = await Promise.all(
    accessibleProjects.map(async ({ project, access }) => ({
      project,
      access,
      valid: (await validateCaveProjectRootAsync(project.root)).ok,
    })),
  );
  // A folder holding Cave's private state can't be given Write (#6451), so a
  // familiar's list says so and Chat offers no grant there (#7104).
  const privateState = familiarId ? canonicalPathForOverlap(cavePrivateStatePath()) : null;
  const launchableProjects = validatedProjects.flatMap(({ project, access, valid }) => {
    if (!valid) return [];
    const listed = access ? { ...project, access } : project;
    return [privateState && overlapsCavePrivateState(listed.root, privateState) ? { ...listed, privateState: true as const } : listed];
  });
  return NextResponse.json({
    ok: true,
    projects: launchableProjects,
  });
}

export async function POST(req: Request) {
  const denied = rejectNonLocalRequest(req);
  if (denied) return denied;
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid JSON" }, { status: 400 });
  }

  const name = String(body.name ?? "").trim();
  const root = String(body.root ?? "").trim();
  if (!name || !root) {
    return NextResponse.json({ ok: false, error: "name and root are required" }, { status: 400 });
  }
  if (!isAllowedNewProjectRoot(root)) {
    // Containment first: out-of-workspace paths get a uniform 403 so the
    // existence checks below cannot be used to probe arbitrary filesystem paths.
    return NextResponse.json(
      {
        ok: false,
        code: PROJECT_ROOT_OUTSIDE_ALLOWED_WORKSPACE_CODE,
        error: PROJECT_ROOT_OUTSIDE_ALLOWED_WORKSPACE_ERROR,
      },
      { status: 403 },
    );
  }
  const validatedRoot = validateCaveProjectRoot(root);
  if (!validatedRoot.ok) {
    return NextResponse.json({ ok: false, error: validatedRoot.error }, { status: 400 });
  }

  // Optional GitHub tie: any accepted spelling normalizes to the canonical
  // https://github.com/owner/repo link; anything else is rejected outright so
  // an arbitrary URL can never be persisted as a project's repository.
  let repoUrl: string | undefined;
  if (typeof body.repoUrl === "string" && body.repoUrl.trim()) {
    const normalized = normalizeGitHubRepoUrl(body.repoUrl);
    if (!normalized) {
      return NextResponse.json(
        { ok: false, error: "repoUrl must be a GitHub repository link (owner/repo or https://github.com/owner/repo)" },
        { status: 400 },
      );
    }
    repoUrl = normalized;
  }

  // Registering pins the folder (#6215); createProject computes the pin, so a
  // caller can never supply one.
  const project = await createProject({
    name,
    root: validatedRoot.root,
    color: typeof body.color === "string" ? body.color : undefined,
    repoUrl,
  });
  return NextResponse.json({ ok: true, project }, { status: 201 });
}
