import { NextResponse } from "next/server";

import { readGrantMutationPayload, rejectRelayedApproval } from "@/lib/server/trusted-grant-mutation";

import { CavePrivateStateGrantError, createAccessGroup, listAccessGroups } from "@/lib/project-permissions";
import {
  invalidShapeResponse,
  memberIdsInput,
  projectGrantsInput,
  requireLocalHumanGrantMutation,
} from "./access-groups-route-shared";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ ok: true, accessGroups: await listAccessGroups() });
}

export async function POST(req: Request) {
  const blocked = requireLocalHumanGrantMutation(req);
  if (blocked) return blocked;
  const payload = await readGrantMutationPayload(req);
  if (payload instanceof Response) return payload;
  const rejected = rejectRelayedApproval(payload, "access group changes must be confirmed directly by the human");
  if (rejected) return rejected;

  const name = typeof payload.name === "string" ? payload.name.trim() : "";
  if (!name) {
    return NextResponse.json({ ok: false, error: "name is required" }, { status: 400 });
  }
  const memberFamiliarIds = memberIdsInput(payload.memberFamiliarIds);
  const projectGrants = projectGrantsInput(payload.projectGrants);
  if (memberFamiliarIds === null || projectGrants === null) {
    return invalidShapeResponse();
  }

  try {
    const group = await createAccessGroup({
      name,
      ...(typeof payload.description === "string" ? { description: payload.description } : {}),
      ...(memberFamiliarIds !== undefined ? { memberFamiliarIds } : {}),
      ...(projectGrants !== undefined ? { projectGrants } : {}),
      // requireLocalHumanGrantMutation is isLocalOrigin-only — the phone cannot
      // reach group routes at all, so the actor is unambiguous here.
      actor: "loopback",
    });
    return NextResponse.json({ ok: true, group });
  } catch (error) {
    if (error instanceof CavePrivateStateGrantError) {
      return NextResponse.json(
        { ok: false, code: error.code, error: error.message, projectId: error.project.id },
        { status: error.status },
      );
    }
    throw error;
  }
}
