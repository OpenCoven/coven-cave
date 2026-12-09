import { NextResponse } from "next/server.js";
import { parseProposalDecisionBody } from "@/lib/proposal-decision-body";
import { activeThreadsAdapter, httpStatusForEnvelope } from "@/lib/threads-adapters";

/** Proposal decisions are validated, persisted and audited by the daemon. */
export async function forwardProposalDecision(
  req: Request,
  params: Promise<{ id: string }>,
  operation: "approve" | "reject",
) {
  const { id } = await params;
  const decision = parseProposalDecisionBody(await req.text());
  if (!decision.ok) return NextResponse.json({ ok: false, error: decision.error }, { status: 400 });
  const envelope = await activeThreadsAdapter()[operation](id, decision.expectedRevision, decision.note);
  return NextResponse.json(envelope, { status: httpStatusForEnvelope(envelope, "POST") });
}
