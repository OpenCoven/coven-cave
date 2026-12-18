import { rejectNonLocalRequest } from "@/lib/server/api-security";
import { forwardProposalDecision } from "../proposal-decision-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const rejected = rejectNonLocalRequest(req);
  if (rejected) return rejected;
  return forwardProposalDecision(req, params, "approve");
}
