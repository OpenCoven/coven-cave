import { NextResponse } from "next/server";
import { activeThreadsAdapter, httpStatusForEnvelope } from "@/lib/threads-adapters";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// GET /api/weaves/[id]/audit — the first audit page of every thread in one
// weave, each in its own envelope (#6750). Opening a weave makes this one
// request instead of one per thread; /api/threads/[id]/audit still pages a
// single thread with ?before=.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const envelope = await activeThreadsAdapter().weaveAudit(id);
  return NextResponse.json(envelope, { status: httpStatusForEnvelope(envelope, "GET") });
}
