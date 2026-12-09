import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { daemonConnectionErrorCode, loadDaemonConnectionSnapshot } from "@/lib/server/daemon-connection-snapshot";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const fresh = request.nextUrl.searchParams.get("fresh") === "1";
  try {
    const snapshot = await loadDaemonConnectionSnapshot({ fresh });
    return NextResponse.json(snapshot);
  } catch (error) {
    const code = daemonConnectionErrorCode(error, "connection-snapshot");
    console.warn(code);
    return NextResponse.json({
      running: false,
      availability: "status-unavailable",
      reason: "Daemon connection status is temporarily unavailable",
      checkedAt: new Date().toISOString(),
    });
  }
}
