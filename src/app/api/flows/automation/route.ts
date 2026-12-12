import { NextResponse } from "next/server";
import { readJsonBody, rejectNonLocalRequest } from "@/lib/server/api-security";
import { FlowConflict } from "@/lib/server/flow-store";
import { confirmWorkflow, workflowReview } from "@/lib/server/workflow-activation";

export const runtime = "nodejs";
export async function POST(request: Request) {
  const forbidden = rejectNonLocalRequest(request);
  if (forbidden) return forbidden;
  const parsed = await readJsonBody<{ id?: string; command?: string; token?: string }>(request, 4096);
  if (!parsed.ok) return parsed.response;
  const { id, command, token } = parsed.body ?? {};
  if (typeof id !== "string" || !id || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(id)) return NextResponse.json({ error: "Invalid workflow." }, { status: 400 });
  try {
    let committed;
    if (command !== "review") {
      if ((command !== "activate" && command !== "pause" && command !== "disable") || typeof token !== "string" ||
          request.headers.get("sec-fetch-site") !== "same-origin" || !request.headers.get("origin")) {
        return NextResponse.json({ error: "Review this action in the local builder." }, { status: 403 });
      }
      committed = await confirmWorkflow(id, command, token);
    }
    const review = await workflowReview(id);
    if (committed !== undefined && committed !== review.revision) throw new FlowConflict("The automation changed again. Refresh to check its state.");
    return NextResponse.json(review, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof FlowConflict ? error.message : "Couldn’t confirm automation state. Reconnect to Coven and refresh before trying again." },
      { status: error instanceof FlowConflict ? 409 : 503 });
  }
}
