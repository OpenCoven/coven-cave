import { NextResponse } from "next/server";

import { readGrantMutationPayload, rejectRelayedApproval, requireTrustedHumanGrantMutation } from "@/lib/server/trusted-grant-mutation";

import {
  CavePrivateStateGrantError,
  ProjectAccessDeniedError,
  resolveGrantProposal,
  undoGrantProposal,
} from "@/lib/project-permissions";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  { params: rawParams }: { params: Promise<{ id: string }> },
) {
  // Local desktop always; the paired phone only behind the desktop opt-in
  // (isLocalOrigin is enforced inside the shared trusted-human gate).
  const blocked = await requireTrustedHumanGrantMutation(req);
  if (blocked) return blocked;
  const params = await rawParams;
  const payload = await readGrantMutationPayload(req);
  if (payload instanceof Response) return payload;
  const rejected = rejectRelayedApproval(payload, "proposal decisions must be confirmed directly by the human");
  if (rejected) return rejected;
  const decision =
    payload.decision === "accepted" ||
    payload.decision === "rejected" ||
    payload.decision === "undo"
      ? payload.decision
      : null;
  if (!decision) {
    return NextResponse.json(
      { ok: false, error: "decision must be accepted, rejected, or undo" },
      { status: 400 },
    );
  }
  try {
    const proposal = decision === "undo"
      ? await undoGrantProposal({ proposalId: params.id })
      : await resolveGrantProposal({
          proposalId: params.id,
          decision,
        });
    return NextResponse.json({ ok: true, proposal });
  } catch (error) {
    if (error instanceof ProjectAccessDeniedError) {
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
