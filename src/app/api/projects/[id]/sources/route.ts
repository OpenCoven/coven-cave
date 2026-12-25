import { NextResponse } from "next/server";

import { loadProjects } from "@/lib/cave-projects";
import {
  ProjectAccessDeniedError,
  assertProjectAccess,
} from "@/lib/project-permissions";
import { isValidProjectIdForSources, type ProjectSourceAuthor } from "@/lib/project-sources";
import { rejectNonLocalRequest } from "@/lib/server/api-security";
import { isValidFamiliarId } from "@/lib/server/familiar-id";
import {
  ProjectSourceLimitError,
  ProjectSourceNotFoundError,
  ProjectSourcesUnreadableError,
  addProjectSource,
  listProjectSources,
  removeProjectSource,
  updateProjectSource,
} from "@/lib/server/project-sources-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Project sources — the shared knowledge base for one project's familiars.
 *
 *   GET    /api/projects/<id>/sources                    → { ok, sources }  (the person: every source)
 *   GET    /api/projects/<id>/sources?familiarId=<fid>   → { ok, sources }  (Full access only: enabled sources)
 *   POST   /api/projects/<id>/sources  body { kind, title, url?, body, enabled?, familiarId? } → { ok, source }
 *   PATCH  /api/projects/<id>/sources  body { sourceId, ...fields } → { ok, source }   (the person only)
 *   DELETE /api/projects/<id>/sources?sourceId=<sid>     → { ok, removed }  (the person only)
 *
 * Every call is desktop-local. A familiar reads or adds sources only with Full
 * (write) access to the project, checked and audited as the "project-sources"
 * surface on each call; Read access is refused like no access. Editing and
 * removing stay with the person.
 */

type Params = { params: Promise<{ id: string }> };

const FAMILIAR_DENIED =
  "Project sources are only for familiars with Full access to this project.";

async function resolveProject(id: string): Promise<Response | null> {
  if (!isValidProjectIdForSources(id)) {
    return NextResponse.json({ ok: false, error: "invalid project id" }, { status: 400 });
  }
  const projects = await loadProjects();
  if (!projects.some((project) => project.id === id)) {
    return NextResponse.json({ ok: false, error: "project not found" }, { status: 404 });
  }
  return null;
}

/** Null when the familiar holds Full access; otherwise the refusal to send. */
async function requireFamiliarAccess(familiarId: string, projectId: string): Promise<Response | null> {
  if (!isValidFamiliarId(familiarId)) {
    return NextResponse.json({ ok: false, error: "invalid familiarId" }, { status: 400 });
  }
  try {
    await assertProjectAccess({ familiarId }, projectId, "project-sources");
    return null;
  } catch (error) {
    if (error instanceof ProjectAccessDeniedError) {
      return NextResponse.json(
        { ok: false, code: "project_write_access_required", error: FAMILIAR_DENIED },
        { status: 403 },
      );
    }
    throw error;
  }
}

/** Edits and removals come from the person directly, never through a familiar. */
function rejectFamiliarRelay(payload: Record<string, unknown>): Response | null {
  if (payload.familiarId != null || payload.proposedBy != null || payload.claimedHumanApproval === true) {
    return NextResponse.json(
      { ok: false, error: "only the person can edit or remove project sources" },
      { status: 403 },
    );
  }
  return null;
}

async function readPayload(req: Request): Promise<Record<string, unknown> | Response> {
  try {
    const value: unknown = await req.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return NextResponse.json({ ok: false, error: "body must be a JSON object" }, { status: 400 });
    }
    return value as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid JSON body" }, { status: 400 });
  }
}

function storeError(error: unknown): Response {
  if (error instanceof ProjectSourceNotFoundError || error instanceof ProjectSourceLimitError) {
    return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
  }
  if (error instanceof ProjectSourcesUnreadableError) {
    return NextResponse.json(
      { ok: false, code: "project_sources_unreadable", error: error.message },
      { status: error.status },
    );
  }
  throw error;
}

export async function GET(req: Request, { params }: Params) {
  const denied = rejectNonLocalRequest(req);
  if (denied) return denied;
  const { id } = await params;
  const missing = await resolveProject(id);
  if (missing) return missing;

  const familiarId = new URL(req.url).searchParams.get("familiarId")?.trim();
  if (familiarId) {
    const refused = await requireFamiliarAccess(familiarId, id);
    if (refused) return refused;
  }
  try {
    const sources = await listProjectSources(id);
    return NextResponse.json({ ok: true, sources: familiarId ? sources.filter((source) => source.enabled) : sources });
  } catch (error) {
    return storeError(error);
  }
}

export async function POST(req: Request, { params }: Params) {
  const denied = rejectNonLocalRequest(req);
  if (denied) return denied;
  const { id } = await params;
  const missing = await resolveProject(id);
  if (missing) return missing;
  const payload = await readPayload(req);
  if (payload instanceof Response) return payload;

  let addedBy: ProjectSourceAuthor = { kind: "human" };
  if (payload.familiarId != null) {
    if (typeof payload.familiarId !== "string" || !payload.familiarId.trim()) {
      return NextResponse.json({ ok: false, error: "invalid familiarId" }, { status: 400 });
    }
    const familiarId = payload.familiarId.trim();
    const refused = await requireFamiliarAccess(familiarId, id);
    if (refused) return refused;
    addedBy = { kind: "familiar", familiarId };
  }

  try {
    const result = await addProjectSource(id, payload, addedBy);
    if (!result.ok) {
      return NextResponse.json({ ok: false, field: result.field, error: result.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true, source: result.source }, { status: 201 });
  } catch (error) {
    return storeError(error);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const denied = rejectNonLocalRequest(req);
  if (denied) return denied;
  const { id } = await params;
  const missing = await resolveProject(id);
  if (missing) return missing;
  const payload = await readPayload(req);
  if (payload instanceof Response) return payload;
  const relayed = rejectFamiliarRelay(payload);
  if (relayed) return relayed;
  if (typeof payload.sourceId !== "string") {
    return NextResponse.json({ ok: false, error: "sourceId is required" }, { status: 400 });
  }

  try {
    const result = await updateProjectSource(id, payload.sourceId, payload);
    if (!result.ok) {
      return NextResponse.json({ ok: false, field: result.field, error: result.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true, source: result.source });
  } catch (error) {
    return storeError(error);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  const denied = rejectNonLocalRequest(req);
  if (denied) return denied;
  const { id } = await params;
  const missing = await resolveProject(id);
  if (missing) return missing;
  const search = new URL(req.url).searchParams;
  if (search.has("familiarId")) {
    return NextResponse.json(
      { ok: false, error: "only the person can edit or remove project sources" },
      { status: 403 },
    );
  }
  const sourceId = search.get("sourceId")?.trim();
  if (!sourceId) {
    return NextResponse.json({ ok: false, error: "sourceId is required" }, { status: 400 });
  }
  try {
    const removed = await removeProjectSource(id, sourceId);
    if (!removed) return NextResponse.json({ ok: false, error: "source not found" }, { status: 404 });
    return NextResponse.json({ ok: true, removed: true });
  } catch (error) {
    return storeError(error);
  }
}
