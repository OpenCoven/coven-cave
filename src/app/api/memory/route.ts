import { NextResponse } from "next/server";
import { listMemoryFileEntries } from "@/lib/server/memory-file-inventory";
import { scopeMemoryFilesToFamiliar } from "@/lib/memory-file-scope";
import { memoryFileCounts, memoryFileStats, parseMemoryFileView } from "@/lib/memory-file-views";

export const dynamic = "force-dynamic";

export type { MemoryEntry } from "@/lib/server/memory-file-inventory";

export async function GET(req: Request) {
  const searchParams = new URL(req.url).searchParams;
  // `view` asks for less than the inventory: `counts` is files per familiar,
  // `stats` is each file's owner, path and modified time. Callers that only
  // count or date files use these, so a boot does not carry every excerpt.
  const view = parseMemoryFileView(searchParams.get("view"));
  if (view === "invalid") {
    return NextResponse.json({ ok: false, error: "Unknown view. Use counts or stats." }, { status: 400 });
  }

  const entries = await listMemoryFileEntries();

  // When a chat session asks for a specific familiar's memory, scope at the
  // source so nothing beyond that familiar's own files crosses the wire: other
  // familiars' files AND ownerless/global pools are dropped. With no
  // `familiarId` (e.g. the cross-familiar management view) the full inventory
  // is returned unchanged.
  const familiarId = searchParams.get("familiarId");
  if (familiarId) {
    const scoped = scopeMemoryFilesToFamiliar(entries, familiarId);
    if (view === "counts") {
      const counts = memoryFileCounts(scoped.visible);
      return NextResponse.json({ ok: true, total: counts.total, counts: counts.byFamiliar });
    }
    return NextResponse.json({
      ok: true,
      entries: view === "stats" ? memoryFileStats(scoped.visible) : scoped.visible,
      hiddenForeignCount: scoped.hiddenForeignCount,
    });
  }

  if (view === "counts") {
    const counts = memoryFileCounts(entries);
    return NextResponse.json({ ok: true, total: counts.total, counts: counts.byFamiliar });
  }
  return NextResponse.json({ ok: true, entries: view === "stats" ? memoryFileStats(entries) : entries });
}
