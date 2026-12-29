import { NextResponse } from "next/server";
import { automationReadResponse } from "../../read-response.ts";
import type { CancelRunResult } from "@/lib/automations/cancel-run";
import { cancelAutomationRun, readAutomationOccurrence } from "@/lib/server/automation-occurrences";
import { isLocalOrigin } from "@/lib/server/local-origin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; occurrenceId: string }> };

/** One occurrence of this automation with its runs and their attempts. */
export async function GET(req: Request, { params }: Params) {
  const { id, occurrenceId } = await params;
  const result = await readAutomationOccurrence(id, occurrenceId, req.signal);
  // Cancel is sent from this computer only, so it is offered only there.
  if (result.kind === "available" && !isLocalOrigin(req)) result.canCancel = false;
  return automationReadResponse(result);
}

const CANCEL_STATUS: Record<CancelRunResult["kind"], number> = {
  cancelled: 200, recovery: 200, pending: 202, refused: 422, absent: 404, invalid: 400, unknown: 503, unsupported: 503, unavailable: 503,
};

/** Ask Coven to cancel this occurrence: `{ command: "cancel", adoptionKey }`. */
export async function POST(req: Request, { params }: Params) {
  if (!isLocalOrigin(req)) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const { id, occurrenceId } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    // invalid JSON: the validator answers { kind: "invalid" } (400).
    body = null;
  }
  const result = await cancelAutomationRun(id, occurrenceId, body, req.signal);
  return NextResponse.json(result, { status: CANCEL_STATUS[result.kind], headers: { "Cache-Control": "no-store" } });
}
