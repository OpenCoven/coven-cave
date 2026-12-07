import { NextResponse } from "next/server";
import { loadTailscaleDevices } from "@/lib/server/tailscale-devices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const result = await loadTailscaleDevices(undefined, { signal: request.signal });
  return NextResponse.json(result);
}
