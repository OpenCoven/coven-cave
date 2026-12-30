/** POST /api/mcp/servers/check { harness, name }: try a saved connector now. */
import { NextResponse } from "next/server";
import { mcpRuntimeFor } from "@/lib/mcp-connect";
import { readJsonBody } from "@/lib/server/api-security";
import { caveWindowOnly } from "@/lib/server/mcp-access";
import { checkMcpServer } from "@/lib/server/mcp-check";
import { listConnectedServers, savedServerSpec } from "@/lib/server/mcp-runtimes";
import { MAX_BODY_BYTES, runtimeErrorResponse } from "../shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const forbidden = caveWindowOnly(req);
  if (forbidden) return forbidden;
  const parsed = await readJsonBody<Record<string, unknown>>(req, MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const target = mcpRuntimeFor(typeof parsed.body.harness === "string" ? parsed.body.harness : null);
  const name = typeof parsed.body.name === "string" ? parsed.body.name : "";
  try {
    const spec = target && name ? await savedServerSpec(target, name) : null;
    if (!target || !spec) return NextResponse.json({ ok: false, code: "missing", error: "That connector is already gone." }, { status: 404 });
    const check = await checkMcpServer(spec);
    // Cave holds no sign-in, so the runtime's word on it settles that part.
    if (check.status === "sign-in" && (await listConnectedServers(target)).some((server) => server.name === name && server.signIn === "done")) {
      return NextResponse.json({ ok: true, check: { status: "connected", detail: "Connected and signed in." } });
    }
    return NextResponse.json({ ok: true, check });
  } catch (error) {
    return runtimeErrorResponse(error);
  }
}
