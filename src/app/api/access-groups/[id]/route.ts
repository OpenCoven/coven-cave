import { NextResponse } from "next/server";

import { readGrantMutationPayload, rejectRelayedApproval } from "@/lib/server/trusted-grant-mutation";

import {
  AccessGroupNotFoundError,
  CavePrivateStateGrantError,
  deleteAccessGroup,
  updateAccessGroup,
} from "@/lib/project-permissions";
import {
  invalidShapeResponse,
  memberIdsInput,
  projectGrantsInput,
  requireLocalHumanGrantMutation,
} from "../access-groups-route-shared";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  { params: rawParams }: { params: Promise<{ id: string }> },
) {
  const blocked = requireLocalHumanGrantMutation(req);
  if (blocked) return blocked;
  const params = await rawParams;
  const payload = await readGrantMutationPayload(req);
  if (payload instanceof Response) return payload;
  const rejected = rejectRelayedApproval(payload, "access group changes must be confirmed directly by the human");
  if (rejected) return rejected;

  const name = payload.name === undefined
    ? undefined
    : typeof payload.name === "string"
      ? payload.name.trim()
      : "";
  if (name === "") {
    return NextResponse.json({ ok: false, error: "name must be a non-empty string" }, { status: 400 });
  }
  const description = payload.description === undefined
    ? undefined
    : payload.description === null
      ? null
      : typeof payload.description === "string"
        ? payload.description
        : undefined;
  const memberFamiliarIds = memberIdsInput(payload.memberFamiliarIds);
  const projectGrants = projectGrantsInput(payload.projectGrants);
  if (memberFamiliarIds === null || projectGrants === null) {
    return invalidShapeResponse();
  }

  try {
    const group = await updateAccessGroup({
      groupId: params.id,
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(memberFamiliarIds !== undefined ? { memberFamiliarIds } : {}),
      ...(projectGrants !== undefined ? { projectGrants } : {}),
      actor: "loopback",
    });
    return NextResponse.json({ ok: true, group });
  } catch (error) {
    if (error instanceof AccessGroupNotFoundError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: error.status });
    }
    if (error instanceof CavePrivateStateGrantError) {
      return NextResponse.json(
        { ok: false, code: error.code, error: error.message, projectId: error.project.id },
        { status: error.status },
      );
    }
    throw error;
  }
}

export async function DELETE(
  req: Request,
  { params: rawParams }: { params: Promise<{ id: string }> },
) {
  const blocked = requireLocalHumanGrantMutation(req);
  if (blocked) return blocked;
  const params = await rawParams;
  let payload: Record<string, unknown> = {};
  try {
    payload = (await req.json()) as Record<string, unknown>;
  } catch {
    // DELETE may ship no body; that's still a valid human-confirmed request.
  }
  const rejected = rejectRelayedApproval(payload, "access group changes must be confirmed directly by the human");
  if (rejected) return rejected;

  const deleted = await deleteAccessGroup(params.id, { actor: "loopback" });
  if (!deleted) {
    return NextResponse.json({ ok: false, error: "access group not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
