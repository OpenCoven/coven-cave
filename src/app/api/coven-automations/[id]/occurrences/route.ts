import { automationReadRoute } from "../read-response.ts";
import { readAutomationOccurrences } from "@/lib/server/automation-occurrences";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** One page of an automation's occurrences, newest first: `?cursor=` continues. */
export const GET = automationReadRoute(readAutomationOccurrences);
