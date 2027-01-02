import { NextResponse } from "next/server.js";
import { TOKEN_HEADER, timingSafeEqualString } from "../../proxy-helpers.ts";
import { rejectNonLocalRequest } from "./api-security.ts";

/**
 * Only Cave's own window may add, try, sign in to or remove a connector (#7172).
 *
 * A connector can be a program that runs outside a familiar's sandbox, so a
 * familiar must never add one, and anything it runs can reach this address. The
 * loopback stamp other local routes accept proves only that a caller is on this
 * computer. The launch token is scrubbed from everything Cave starts, so holding
 * it is what tells the window apart. A server started without one is browser
 * development, where the local rule is all there is; a packaged app never is.
 */
export function caveWindowOnly(req: Request): NextResponse | null {
  const remote = rejectNonLocalRequest(req);
  if (remote) return remote;
  const token = process.env.COVEN_CAVE_AUTH_TOKEN?.trim();
  const allowed = token
    ? timingSafeEqualString(req.headers.get(TOKEN_HEADER) ?? "", token)
    : process.env.COVEN_CAVE_BUNDLE !== "1";
  return allowed ? null : NextResponse.json(
    { ok: false, code: "window-only", error: "Open Cave on this computer to change connectors." },
    { status: 403 },
  );
}
