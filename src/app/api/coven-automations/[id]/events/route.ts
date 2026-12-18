import { automationReadRoute } from "../read-response.ts";
import { readAutomationHistory } from "@/lib/server/automation-history";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = automationReadRoute(readAutomationHistory);
