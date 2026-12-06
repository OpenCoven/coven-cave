import { loadConversation } from "@/lib/cave-conversations";
import { loadPathGrant, setPathGrant } from "@/lib/runtime-path-grants";
import { requireTrustedHumanGrantMutation } from "@/lib/server/trusted-grant-mutation";
import { requestChatStop } from "@/lib/server/chat-stop-registry";
import { runtimePathGrantHandler } from "@/lib/server/runtime-path-grant-handler";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const handle = runtimePathGrantHandler({
  trusted: requireTrustedHumanGrantMutation,
  ownsConversation: async (sessionId, familiarId) => (await loadConversation(sessionId))?.familiarId === familiarId,
  load: loadPathGrant,
  save: setPathGrant,
  stop: requestChatStop,
});
export const GET = handle;
export const POST = handle;
