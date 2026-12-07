import { dismissItem } from "@/lib/cave-inbox";
import { startScheduler } from "@/lib/inbox-scheduler";
import { createInboxItemPost } from "../item-update-response";

export const dynamic = "force-dynamic";

startScheduler();

export const POST = createInboxItemPost(dismissItem);
