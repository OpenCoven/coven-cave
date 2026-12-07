import { NextResponse } from "next/server.js";
import { JsonBodyTooLargeError, parseBoundedJsonBody } from "../voice/bounded-json.ts";

import { LOCAL_REQUEST_REQUIRED_CODE } from "../project-errors.ts";
import { isLocalOrigin } from "./local-origin.ts";
import {
  MOBILE_ACCESS_HEADER,
  VALIDATED_SIDECAR_QUERY_HEADER,
} from "../../proxy-helpers.ts";
import { isValidResearchMediaTicketRequest } from "../research-media-ticket.ts";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

function localRequestRequired(): NextResponse {
  // Keep the legacy forbidden error for callers that only understand the old
  // response, while the code gives clients a stable repair path.
  return NextResponse.json(
    { ok: false, code: LOCAL_REQUEST_REQUIRED_CODE, error: "forbidden" },
    { status: 403 },
  );
}

export type JsonBodyResult<T> =
  | { ok: true; body: T }
  | { ok: false; response: NextResponse };

function hostName(value: string | null): string {
  if (!value) return "";
  if (value.startsWith("[")) return value.slice(0, value.indexOf("]") + 1);
  return value.split(":")[0];
}

function isLocalHost(value: string | null): boolean {
  return LOCAL_HOSTS.has(hostName(value));
}

export function rejectNonLocalRequest(req: Request): NextResponse | null {
  // Delegate the mobile-proxy marker, packaged sidecar-token, and loopback-Host
  // checks to the shared isLocalOrigin gate so the desktop-only security policy
  // lives in exactly one place (see local-origin.ts). We then layer this
  // route family's stricter Origin-header parsing on top.
  if (!isLocalOrigin(req)) {
    return localRequestRequired();
  }

  const origin = req.headers.get("origin");
  if (origin) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      return localRequestRequired();
    }
    if (!isLocalHost(parsed.host)) {
      return localRequestRequired();
    }
  }

  return null;
}

export function rejectResearchRunStreamRequest(req: Request): NextResponse | null {
  const ordinary = rejectNonLocalRequest(req);
  if (!ordinary) return null;
  if (req.headers.get(MOBILE_ACCESS_HEADER) === "1") return ordinary;
  if (req.headers.get(VALIDATED_SIDECAR_QUERY_HEADER) !== "1") return ordinary;
  if (!isLocalHost(req.headers.get("host"))) return ordinary;
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      if (!isLocalHost(new URL(origin).host)) return ordinary;
    } catch {
      return ordinary;
    }
  }
  return null;
}

/**
 * Research media is the one local route that must accept a native media
 * subrequest. A Tauri HTMLMediaElement cannot attach the sidecar header, so a
 * valid generation-scoped media ticket is an alternative credential. Keep the
 * exception here rather than weakening the shared local-origin rule used by
 * desktop-only APIs.
 */
export async function rejectResearchMediaRequest(req: Request): Promise<NextResponse | null> {
  const ordinary = rejectNonLocalRequest(req);
  if (!ordinary) return null;

  if (req.headers.get(MOBILE_ACCESS_HEADER) === "1") return ordinary;
  const host = req.headers.get("host");
  if (!isLocalHost(host)) return ordinary;
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      if (!isLocalHost(new URL(origin).host)) return ordinary;
    } catch {
      return ordinary;
    }
  }
  const secret = process.env.COVEN_CAVE_AUTH_TOKEN?.trim();
  return await isValidResearchMediaTicketRequest(req, secret) ? null : ordinary;
}

export async function readJsonBody<T>(req: Request, maxBytes: number): Promise<JsonBodyResult<T>> {
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    // Start teardown without awaiting an untrusted source's cancel promise.
    void req.body?.cancel(new TypeError("application/json required")).catch(() => {});
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "application/json required" }, { status: 415 }),
    };
  }

  const contentLength = req.headers.get("content-length");
  if (contentLength && Number(contentLength) > maxBytes) {
    void req.body?.cancel(new JsonBodyTooLargeError()).catch(() => {});
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "request body too large" }, { status: 413 }),
    };
  }

  let parsed: unknown;
  try {
    parsed = await parseBoundedJsonBody(req, maxBytes);
    req.signal.throwIfAborted();
  } catch (error) {
    if (req.signal.aborted) {
      return { ok: false, response: NextResponse.json({ ok: false, error: "Request cancelled" }, { status: 499 }) };
    }
    if (error instanceof JsonBodyTooLargeError) {
      return { ok: false, response: NextResponse.json({ ok: false, error: "request body too large" }, { status: 413 }) };
    }
    if (!(error instanceof SyntaxError) && !(error instanceof TypeError)) throw error;
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "invalid json body" }, { status: 400 }),
    };
  }

  // Guarded routes read `parsed.body.field`; a non-object root (JSON null,
  // primitive, or array) would throw a TypeError → Next 500. Reject it here so
  // callers get a clean 400 instead.
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "invalid json body" }, { status: 400 }),
    };
  }

  return { ok: true, body: parsed as T };
}

/**
 * Local-origin gate for routes the phone legitimately mutates. The iOS chat
 * list owns archive, pin and delete for server-side conversations (#5429) and
 * reaches `/api/sessions/{id}` over the mobile proxy, where every request
 * carries the mobile-access marker — which `rejectNonLocalRequest` treats as
 * a desktop-only violation, so the phone's archive silently rolled back.
 *
 * The proxy strips any client-supplied marker and re-adds it only after the
 * mobile credential AND the CSRF source gate have passed (see proxy.ts), so
 * the marker is proof of authenticated mobile ingress, not a client claim.
 * Everything else — loopback Host, sidecar token, Origin — still has to pass
 * the strict local rule. Do not reach for this on routes that launch local
 * binaries or touch the filesystem with the user's authority.
 */
export function rejectNonLocalOrMobileRequest(req: Request): NextResponse | null {
  if (isMobileAccessRequest(req)) return null;
  return rejectNonLocalRequest(req);
}

/**
 * True when the proxy admitted this request as mobile ingress. Only meaningful
 * after rejectNonLocalOrMobileRequest: the proxy strips any client-sent marker
 * and sets it only once the phone's credential and CSRF gate pass. Routes use
 * it to narrow what a phone may change to the fields it actually edits.
 */
export function isMobileAccessRequest(req: Request): boolean {
  return req.headers.get(MOBILE_ACCESS_HEADER) === "1";
}
