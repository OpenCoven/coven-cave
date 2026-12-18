import { automationReadResponse } from "../../read-response.ts";
import { readAutomationOccurrence } from "@/lib/server/automation-occurrences";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One occurrence of this automation with its runs and their attempts. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; occurrenceId: string }> }) {
  const { id, occurrenceId } = await params;
  const result = await readAutomationOccurrence(id, occurrenceId, req.signal);
  return automationReadResponse(result);
}
