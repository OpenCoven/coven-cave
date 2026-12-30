import { readJsonBody } from "@/lib/server/api-security";
import { ownerForPhone } from "@/lib/server/chat-command-owner";
import { CommandReviewError, ChatCommandRuns } from "@/lib/server/chat-command-runs";
import { resolveCommandReview } from "@/lib/server/chat-command-review";
import { launchChatCommand } from "@/lib/server/chat-command-terminal";
import { isVerifiedMobileRequest, requirePhoneCommandRun } from "@/lib/server/trusted-grant-mutation";
import { ProjectAccessDeniedError } from "@/lib/project-permissions";

export const runtime = "nodejs";

const key = Symbol.for("opencoven.cave.chatCommandRuns");
const state = globalThis as typeof globalThis & { [key]?: ChatCommandRuns };
const runs = state[key] ??= new ChatCommandRuns((review) => resolveCommandReview(review), launchChatCommand);

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Review, start and follow one Bash block from a saved reply (#6580).
 *
 * This is not a terminal: /api/pty* stays refused to phones. Every operation
 * needs a verified phone and the desktop's "Allow commands from phone" switch.
 * Stop alone works with the switch off, so turning it off can't strand a
 * running command.
 */
export async function POST(req: Request) {
  const refused = await requirePhoneCommandRun(req);
  if (refused && !isVerifiedMobileRequest(req)) return reply(await refused.json(), refused.status);
  const bearer = /^Bearer ([^\s]+)$/i.exec(req.headers.get("authorization") ?? "")?.[1] ?? null;
  const owner = ownerForPhone(bearer);
  const parsed = await readJsonBody<Record<string, unknown>>(req, 512 * 1024);
  if (!parsed.ok) return parsed.response;
  const { action, id, sessionId, familiarId, projectId, script, input } = parsed.body;
  if (refused && action !== "stop") return reply(await refused.json(), refused.status);
  try {
    if (action === "review" && typeof sessionId === "string" && typeof familiarId === "string"
      && typeof projectId === "string" && typeof script === "string") {
      return reply(runs.prepare(owner, await resolveCommandReview({ sessionId, familiarId, projectId, script })));
    }
    if (typeof id === "string") {
      if (action === "approve") return reply(await runs.approve(owner, id));
      if (action === "attach" || action === "stop" || (action === "input" && typeof input === "string")) {
        return reply(await runs.operate(owner, id, action, typeof input === "string" ? input : undefined));
      }
    }
    return reply({ ok: false, error: "Invalid command action." }, 400);
  } catch (error) {
    if (error instanceof CommandReviewError) return reply({ ok: false, code: error.code, error: error.message }, error.status);
    if (error instanceof ProjectAccessDeniedError) {
      return reply({ ok: false, code: "refused", error: "This familiar can't run commands in that project." }, 403);
    }
    return reply({ ok: false, code: "refused", error: "The command's chat and project couldn't be checked." }, 409);
  }
}
