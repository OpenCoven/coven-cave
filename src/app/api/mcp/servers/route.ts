/**
 * /api/mcp/servers: the connectors a runtime has, and changing them (#7172).
 *
 * GET    ?harness=            the runtime's own list. Never a key's value.
 * POST   { harness, server | spec, values, replace, anyway }
 *                             try it, then save it in the runtime's settings
 * DELETE { harness, name }    remove it from those settings
 *
 * Only Cave's own window may call these; see mcp-access.ts.
 */
import { NextResponse } from "next/server";
import { MCP_RUNTIME_NAMES, mcpRuntimeFor, serverSpecProblem, withValues, type McpServerSpec } from "@/lib/mcp-connect";
import { readJsonBody, rejectNonLocalRequest } from "@/lib/server/api-security";
import { caveWindowOnly } from "@/lib/server/mcp-access";
import { catalogServers } from "@/lib/server/mcp-catalog";
import { checkMcpServer, type McpCheck } from "@/lib/server/mcp-check";
import {
  canSavePrivately,
  connectRefusal,
  connectServer,
  listConnectedServers,
  McpRuntimeError,
  removeServer,
  savedServerSpec,
  type ConnectedServer,
} from "@/lib/server/mcp-runtimes";
import { MAX_BODY_BYTES, runtimeErrorResponse, settingsChanged, stringRecord } from "./shared";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export type McpServersResponse = {
  ok: boolean;
  /** Null when this familiar's runtime keeps its connectors to itself. */
  runtimeName: string | null;
  /** Whether this window may change them. */
  canChange: boolean;
  /** Whether a key can be handed over without showing it. */
  takesKeys: boolean;
  servers: ConnectedServer[];
  error?: string;
};

export type McpConnectResponse =
  | { ok: true; name: string; check: McpCheck }
  | { ok: false; code: string; error: string; check?: McpCheck };

const problem = (code: string, error: string, status: number) => NextResponse.json({ ok: false, code, error }, { status });

export async function GET(req: Request) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;
  const target = mcpRuntimeFor(new URL(req.url).searchParams.get("harness"));
  if (!target) {
    return NextResponse.json({ ok: true, runtimeName: null, canChange: false, takesKeys: false, servers: [] } satisfies McpServersResponse);
  }
  const answer = {
    runtimeName: MCP_RUNTIME_NAMES[target],
    canChange: caveWindowOnly(req) === null,
    takesKeys: canSavePrivately(target),
  };
  try {
    return NextResponse.json({ ok: true, ...answer, servers: await listConnectedServers(target) } satisfies McpServersResponse);
  } catch (error) {
    const message = error instanceof McpRuntimeError ? error.message : "Connectors couldn't be loaded.";
    return NextResponse.json({ ok: false, ...answer, servers: [], error: message } satisfies McpServersResponse);
  }
}

/** Only the fields a server has, as text. Anything else in the body is dropped. */
function customSpec(value: unknown): McpServerSpec | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const text = (item: unknown) => (typeof item === "string" && item.trim() ? item.trim() : undefined);
  const name = text(raw.name);
  if (!name || (raw.args !== undefined && (!Array.isArray(raw.args) || raw.args.some((arg) => typeof arg !== "string")))) return null;
  const url = text(raw.url);
  const headers = stringRecord(raw.headers);
  const env = stringRecord(raw.env);
  return url
    ? { name, url, transport: raw.transport === "sse" ? "sse" : "http", ...(headers ? { headers } : {}) }
    : { name, command: text(raw.command), args: (raw.args as string[] | undefined) ?? [], ...(env ? { env } : {}) };
}

export async function POST(req: Request) {
  const forbidden = caveWindowOnly(req);
  if (forbidden) return forbidden;
  const parsed = await readJsonBody<Record<string, unknown>>(req, MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const { body } = parsed;
  const target = mcpRuntimeFor(typeof body.harness === "string" ? body.harness : null);
  if (!target) return problem("unsupported", "Cave can't change this runtime's connectors.", 400);

  // A Marketplace server is named, never sent, so what runs is what was listed.
  const listed = typeof body.server === "string" ? (await catalogServers()).get(body.server) : undefined;
  if (typeof body.server === "string" && !listed) return problem("unknown", "That connector isn't in the directory any more.", 404);
  const base = listed?.spec ?? customSpec(body.spec);
  if (!base) return problem("invalid", "Paste a link, a command or setup code.", 400);
  const replace = body.replace === true;

  try {
    let spec = withValues(base, stringRecord(body.values) ?? {});
    // Updating a listed server keeps the keys it was saved with.
    if (listed && replace) spec = withValues(spec, (await savedServerSpec(target, spec.name))?.env ?? {});
    const wrong = serverSpecProblem(spec);
    if (wrong) return problem("invalid", wrong, 400);
    const refused = connectRefusal(target, spec);
    if (refused) throw refused;
    if (!replace && (await listConnectedServers(target)).some((server) => server.name === spec.name)) {
      return problem("exists", `There's already a connector called ${spec.name}.`, 409);
    }
    const check = await checkMcpServer(spec);
    if (check.status === "failed" && body.anyway !== true) {
      return NextResponse.json({ ok: false, code: "check-failed", error: check.detail, check } satisfies McpConnectResponse, { status: 422 });
    }
    await connectServer(target, spec, { replace });
    settingsChanged(target);
    return NextResponse.json({ ok: true, name: spec.name, check } satisfies McpConnectResponse);
  } catch (error) {
    return runtimeErrorResponse(error);
  }
}

export async function DELETE(req: Request) {
  const forbidden = caveWindowOnly(req);
  if (forbidden) return forbidden;
  const parsed = await readJsonBody<Record<string, unknown>>(req, MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const target = mcpRuntimeFor(typeof parsed.body.harness === "string" ? parsed.body.harness : null);
  if (!target) return problem("unsupported", "Cave can't change this runtime's connectors.", 400);
  try {
    // Only a name the runtime itself lists, so nothing else reaches its command.
    const name = (await listConnectedServers(target)).find((server) => server.name === parsed.body.name)?.name;
    if (name) await removeServer(target, name);
    settingsChanged(target);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof McpRuntimeError && error.code === "missing") return NextResponse.json({ ok: true });
    return runtimeErrorResponse(error);
  }
}
