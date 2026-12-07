import { createHash } from "node:crypto";
import { readJsonBody } from "@/lib/server/api-security";
import { CommandReviewError, ChatCommandRuns } from "@/lib/server/chat-command-runs";
import { resolveCommandReview } from "@/lib/server/chat-command-review";
import { launchChatCommand } from "@/lib/server/chat-command-terminal";
import { isValidMobileAccessCredential } from "@/lib/mobile-access-token";
import { ProjectAccessDeniedError } from "@/lib/project-permissions";

export const runtime = "nodejs";

const key = Symbol.for("opencoven.cave.chatCommandRuns");
const state = globalThis as typeof globalThis & { [key]?: ChatCommandRuns };
const runs = state[key] ??= new ChatCommandRuns(resolveCommandReview, launchChatCommand);

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request) {
  // Like /api/pty-ws, managed-device pairing alone cannot authorize a shell.
  // The gateway rejects managed ingress to /api/pty*. Require the explicit
  // terminal credential on every operation, including read-only attachment.
  const bearer = /^Bearer ([^\s]+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  const secret = process.env.COVEN_CAVE_ACCESS_TOKEN?.trim();
  if (!bearer || !secret || !(await isValidMobileAccessCredential({ supplied: bearer, expectedSecret: secret })).ok) {
    return reply({ error: "A valid terminal credential is required." }, 403);
  }
  const owner = createHash("sha256").update(bearer).digest("hex");
  const parsed = await readJsonBody<Record<string, unknown>>(req, 512 * 1024);
  if (!parsed.ok) return parsed.response;
  const { action, id, sessionId, familiarId, projectId, script, input } = parsed.body;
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
    return reply({ error: "Invalid terminal action." }, 400);
  } catch (error) {
    if (error instanceof CommandReviewError) return reply({ error: error.message }, error.status);
    if (error instanceof ProjectAccessDeniedError) return reply({ error: "Project shell access denied." }, 403);
    return reply({ error: "The command context could not be verified." }, 409);
  }
}
