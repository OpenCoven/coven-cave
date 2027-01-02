/** POST /api/mcp/servers/sign-in { harness, name }: open the service's own
 *  sign-in page in the browser, and answer once it is done. */
import { NextResponse } from "next/server";
import { mcpRuntimeFor } from "@/lib/mcp-connect";
import { readJsonBody } from "@/lib/server/api-security";
import { caveWindowOnly } from "@/lib/server/mcp-access";
import { listConnectedServers, signInToServer } from "@/lib/server/mcp-runtimes";
import { MAX_BODY_BYTES, runtimeErrorResponse, settingsChanged } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const forbidden = caveWindowOnly(req);
  if (forbidden) return forbidden;
  const parsed = await readJsonBody<Record<string, unknown>>(req, MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const target = mcpRuntimeFor(typeof parsed.body.harness === "string" ? parsed.body.harness : null);
  try {
    const server = target && (await listConnectedServers(target)).find((item) => item.name === parsed.body.name);
    if (!target || !server) return NextResponse.json({ ok: false, code: "missing", error: "That connector is already gone." }, { status: 404 });
    if (server.transport === "stdio") return NextResponse.json({ ok: false, code: "failed", error: "This connector signs in by itself." }, { status: 400 });
    await signInToServer(target, server.name);
    settingsChanged(target);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return runtimeErrorResponse(error);
  }
}
