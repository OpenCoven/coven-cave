import { automationReadRoute } from "../read-response.ts";
import { readAutomationFeed } from "@/lib/server/automation-feed";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * One changefeed stream of this automation from `?checkpoint=`:
 * `?stream=automation` (the default), or `?stream=occurrence|run&streamId=…`.
 * A checkpoint Coven no longer holds answers 410 so the caller re-reads state.
 */
export const GET = automationReadRoute(readAutomationFeed);
