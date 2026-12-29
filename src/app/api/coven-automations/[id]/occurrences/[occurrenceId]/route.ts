import { NextResponse } from "next/server";
import { automationReadResponse } from "../../read-response.ts";
import type { CancelRunResult } from "@/lib/automations/cancel-run";
import type { RetryRunResult } from "@/lib/automations/retry-run";
import { cancelAutomationRun, readAutomationOccurrence, retryAutomationRun } from "@/lib/server/automation-occurrences";
import { isLocalOrigin } from "@/lib/server/local-origin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; occurrenceId: string }> };

/** One occurrence of this automation with its runs and their attempts. */
export async function GET(req: Request, { params }: Params) {
  const { id, occurrenceId } = await params;
  const result = await readAutomationOccurrence(id, occurrenceId, req.signal);
  // Commands are sent from this computer only, so they are offered only there.
  if (result.kind === "available" && !isLocalOrigin(req)) result.canCancel = result.canRetry = false;
  return automationReadResponse(result);
}

const COMMAND_STATUS: Record<CancelRunResult["kind"] | RetryRunResult["kind"], number> = {
  cancelled: 200, recovery: 200, retried: 200, pending: 202, refused: 422, absent: 404, invalid: 400, unknown: 503, unsupported: 503, unavailable: 503,
};

/**
 * Ask Coven to cancel this occurrence, `{ command: "cancel", adoptionKey }`, or to retry its held
 * run, `{ command: "retry", adoptionKey, runId, attemptNumber, disposition }`.
 */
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
  const retry = typeof body === "object" && body !== null && "command" in body && body.command === "retry";
  const result = await (retry ? retryAutomationRun : cancelAutomationRun)(id, occurrenceId, body, req.signal);
  return NextResponse.json(result, { status: COMMAND_STATUS[result.kind], headers: { "Cache-Control": "no-store" } });
}
