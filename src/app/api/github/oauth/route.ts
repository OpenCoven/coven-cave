import { readJsonBody, rejectNonLocalRequest } from "@/lib/server/api-security";
import { readEnvLocalValue } from "@/lib/env-file";
import { githubDeviceLogin } from "@/lib/server/github-device-login";

export const runtime = "nodejs";
const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req: Request) {
  const blocked = rejectNonLocalRequest(req);
  if (blocked) return blocked;
  const origin = req.headers.get("origin");
  if ((origin && new URL(origin).host !== req.headers.get("host")) || !req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return reply({ error: "Use GitHub sign-in from this Cave workspace." }, 403);
  }
  const parsed = await readJsonBody<{ action?: string; id?: string }>(req, 1024);
  if (!parsed.ok) return parsed.response;
  const { action, id } = parsed.body;
  try {
    if (action === "start") {
      // Public identifier for the OpenCoven-owned Coven Cave OAuth application.
      const client = process.env.CAVE_GITHUB_OAUTH_CLIENT_ID?.trim() || readEnvLocalValue("CAVE_GITHUB_OAUTH_CLIENT_ID")?.trim() || "Ov23lig42lQhQNF3Rxta";
      return reply(await githubDeviceLogin.start(client));
    }
    if (typeof id === "string" && action === "poll") return reply(await githubDeviceLogin.poll(id));
    if (typeof id === "string" && action === "cancel") { githubDeviceLogin.cancel(id); return reply({ ok: true }); }
    return reply({ error: "Invalid sign-in request." }, 400);
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : "GitHub sign-in failed." }, 400);
  }
}
