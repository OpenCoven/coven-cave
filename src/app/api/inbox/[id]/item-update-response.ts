import { NextResponse } from "next/server";
import { isLocalOrigin } from "@/lib/server/local-origin";
import type { InboxItem } from "@/lib/cave-inbox";
import { broadcastUpdated } from "@/lib/inbox-scheduler";

export function updatedInboxItemResponse(item: InboxItem | null) {
  if (!item) {
    return NextResponse.json({ ok: false, error: "not found" }, { status: 404 });
  }
  broadcastUpdated(item);
  return NextResponse.json({ ok: true, item });
}

export function createInboxItemPost(mutate: (id: string) => Promise<InboxItem | null>) {
  return async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
    if (!isLocalOrigin(req)) {
      return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
    }
    const { id } = await params;
    return updatedInboxItemResponse(await mutate(id));
  };
}
