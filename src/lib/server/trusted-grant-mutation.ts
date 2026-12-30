import { NextResponse } from "next/server.js";

import { MOBILE_ACCESS_HEADER } from "../../proxy-helpers.ts";
import { loadMobileWriteAccess } from "../project-permissions.ts";
import { isLocalOrigin } from "./local-origin.ts";

/**
 * True when the proxy has marked this request as coming from the human's
 * paired phone. The marker is trustworthy because the proxy strips any
 * client-supplied `x-coven-cave-mobile-access` header and re-adds it only
 * after validating the mobile credential (pinned in
 * project-permission-routes.test.ts).
 */
export function isVerifiedMobileRequest(req: Request): boolean {
  return req.headers.get(MOBILE_ACCESS_HEADER) === "1";
}

async function requireTrustedHumanMutation(
  req: Request,
  optIn: "allowMobileGrantMutations" | "allowMobileCanvasWrites",
  phoneError: string,
  desktopError: string,
): Promise<Response | null> {
  if (isLocalOrigin(req)) return null;
  if (isVerifiedMobileRequest(req)) {
    const access = await loadMobileWriteAccess();
    if (access[optIn]) return null;
    return NextResponse.json({ ok: false, error: phoneError }, { status: 403 });
  }
  return NextResponse.json({ ok: false, error: desktopError }, { status: 403 });
}

/**
 * Gate for human-confirmed grant mutations (direct grants, proposal
 * decisions). The local desktop (loopback) always qualifies. The human's
 * paired phone qualifies ONLY when the desktop opt-in
 * `allowMobileGrantMutations` is enabled — the flag itself is mutable only
 * from the desktop (/api/mobile-permissions PATCH is loopback-gated), so the
 * phone can never widen its own authority. Familiar-relayed approval fields
 * are rejected separately by the shared rejectRelayedApproval guard.
 */
export async function requireTrustedHumanGrantMutation(req: Request): Promise<Response | null> {
  return requireTrustedHumanMutation(
    req,
    "allowMobileGrantMutations",
    "grant changes from the phone are disabled — enable \u201cAllow permission changes from phone\u201d in desktop Settings",
    "grant changes must be confirmed from the local desktop",
  );
}

/**
 * Gate for canvas mutations (generate/refine saves, annotations, layout,
 * deletes). Same trust shape as grant mutations: the local desktop always
 * qualifies; the human's paired phone qualifies ONLY behind the desktop
 * opt-in `allowMobileCanvasWrites` (mutable only from loopback). With the
 * flag off the phone's Canvas tab is view mode — GET /api/canvas stays open,
 * every write lands here.
 */
export async function requireTrustedHumanCanvasMutation(req: Request): Promise<Response | null> {
  return requireTrustedHumanMutation(
    req,
    "allowMobileCanvasWrites",
    "canvas edits from the phone are disabled — enable “Allow canvas edits from phone” in desktop Settings",
    "canvas edits must come from the local desktop",
  );
}

/**
 * Gate for running a reviewed Bash block from a saved reply (#6580). Only the
 * human's paired phone uses it, and only behind the desktop opt-in
 * `allowMobileCommandRuns` (mutable only from loopback). It never admits a
 * phone to the terminal: /api/pty* stays desktop-only.
 */
export async function requirePhoneCommandRun(req: Request): Promise<Response | null> {
  if (!isVerifiedMobileRequest(req)) {
    return NextResponse.json({ ok: false, error: "commands can only be run here from a paired phone" }, { status: 403 });
  }
  if ((await loadMobileWriteAccess()).allowMobileCommandRuns) return null;
  return NextResponse.json({
    ok: false,
    code: "phone_commands_off",
    error: "commands from the phone are disabled — enable “Allow commands from phone” in desktop Settings",
  }, { status: 403 });
}

/** Grant mutations require the human to confirm directly. */
export function rejectRelayedApproval(payload: Record<string, unknown>, error: string): Response | null {
  if (
    payload.familiarId != null ||
    payload.proposedBy != null ||
    payload.claimedHumanApproval === true
  ) {
    return NextResponse.json(
      { ok: false, error },
      { status: 403 },
    );
  }
  return null;
}

export async function readGrantMutationPayload(req: Request): Promise<Record<string, unknown> | Response> {
  try {
    return (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid JSON body" }, { status: 400 });
  }
}
