import { NextResponse } from "next/server";
import {
  createItem,
  loadInbox,
  InboxStorageError,
  type InboxItem,
  type ItemKind,
  type ItemStatus,
  type InboxMedia,
  type LinkRef,
  type Recurrence,
} from "@/lib/cave-inbox";
import { broadcastCreated, startScheduler } from "@/lib/inbox-scheduler";
import { isLocalOrigin } from "@/lib/server/local-origin";

export const dynamic = "force-dynamic";

// Guarantee the scheduler is alive even if instrumentation.ts was bypassed.
startScheduler();

function storageErrorResponse(error: unknown) {
  if (!(error instanceof InboxStorageError)) throw error;
  return NextResponse.json(
    { ok: false, code: error.code, error: error.message },
    { status: 503 },
  );
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const filter = url.searchParams.get("status") as ItemStatus | null;
  let file;
  try {
    file = await loadInbox();
  } catch (error) {
    return storageErrorResponse(error);
  }
  const items = filter
    ? file.items.filter((i) => i.status === filter)
    : file.items;
  return NextResponse.json({ ok: true, items, canWrite: isLocalOrigin(req) });
}

export async function POST(req: Request) {
  if (!isLocalOrigin(req)) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  let body: {
    kind?: ItemKind;
    title?: string;
    body?: string;
    fireAt?: string | null;
    allDay?: boolean;
    recurrence?: Recurrence;
    whenText?: string | null;
    source?: "user" | "agent" | "system";
    familiarId?: string | null;
    sessionId?: string | null;
    link?: LinkRef | null;
    media?: InboxMedia | null;
    auto?: string | null;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid json body" }, { status: 400 });
  }
  if (!body.title || !body.title.trim()) {
    return NextResponse.json({ ok: false, error: "title required" }, { status: 400 });
  }
  if (body.allDay !== undefined && typeof body.allDay !== "boolean") {
    return NextResponse.json({ ok: false, error: "allDay must be a boolean" }, {status:400});
  }
  const kind: ItemKind = body.kind ?? "reminder";
  if (kind === "reminder" && !body.fireAt) {
    return NextResponse.json(
      { ok: false, error: "reminder requires fireAt" },
      { status: 400 },
    );
  }
  let item: InboxItem;
  try {
    item = await createItem({
      kind,
      title: body.title,
      body: body.body,
      fireAt: body.fireAt,
      allDay: body.allDay,
      recurrence: body.recurrence,
      whenText: typeof body.whenText === "string" ? body.whenText : null,
      source: body.source ?? (kind === "agent" ? "agent" : "user"),
      familiarId: body.familiarId,
      sessionId: body.sessionId,
      link: body.link,
      media: body.media,
      auto: body.auto,
    });
  } catch (error) {
    return storageErrorResponse(error);
  }
  broadcastCreated(item);
  return NextResponse.json({ ok: true, item });
}
