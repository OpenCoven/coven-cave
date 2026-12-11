// Settings → Antigravity CLI (#6857). GET reports the install, version,
// floor and sign-in; POST installs or updates the Homebrew cask. Local
// requests only: this runs Homebrew on the computer running Cave.

import { NextResponse } from "next/server";
import { rejectNonLocalRequest } from "@/lib/server/api-security";
import { readAgySetupStatus, runAgySetupAction } from "@/lib/server/agy-setup";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const denied = rejectNonLocalRequest(req);
  if (denied) return denied;
  try {
    return NextResponse.json({ ok: true, status: await readAgySetupStatus() });
  } catch {
    return NextResponse.json({ ok: false, error: "Couldn't check the Antigravity CLI. Retry." }, { status: 503 });
  }
}

export async function POST(req: Request) {
  const denied = rejectNonLocalRequest(req);
  if (denied) return denied;
  let body: { action?: unknown; confirm?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid json body" }, { status: 400 });
  }
  if (body.action !== "install" && body.action !== "update") {
    return NextResponse.json({ ok: false, error: "unknown action" }, { status: 400 });
  }
  if (body.confirm !== true) {
    return NextResponse.json({ ok: false, error: "explicit confirmation required" }, { status: 400 });
  }
  const result = await runAgySetupAction(body.action);
  if (result.ok) return NextResponse.json({ ok: true, status: result.status });
  const status = result.code === "busy" ? 409 : result.code === "not_available" ? 409 : 502;
  return NextResponse.json(
    { ok: false, code: result.code, error: result.error, ...(result.status ? { status: result.status } : {}) },
    { status, ...(result.code === "busy" ? { headers: { "Retry-After": "5" } } : {}) },
  );
}
