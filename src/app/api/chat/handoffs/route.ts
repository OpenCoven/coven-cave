import { NextResponse } from "next/server";
import { isHandoffDigest, listHandoffDeliveries } from "@/lib/server/handoff-delivery-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Where a handoff was already delivered, so every device knows (#6630). */
export async function GET(req: Request) {
  const digest = new URL(req.url).searchParams.get("digest");
  if (!isHandoffDigest(digest)) {
    return NextResponse.json({ ok: false, error: "Invalid handoff." }, { status: 400 });
  }
  try {
    return NextResponse.json(
      { ok: true, deliveries: await listHandoffDeliveries(digest) },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    console.warn("[handoff] deliveries unavailable", error);
    return NextResponse.json({ ok: false, error: "Cave couldn't check where this handoff was sent." }, { status: 503 });
  }
}
