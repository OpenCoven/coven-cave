import { NextResponse } from "next/server.js";
import { rejectNonLocalRequest } from "@/lib/server/api-security";
import { resolveRepoRoot } from "@/lib/server/issue-worktree-provision";
import { QUEUE_REFRESH_MAX_AGE_MS } from "@/lib/server/github-queue-cache";
import { readSharedPullRequests } from "@/lib/server/queue-pull-requests";

// Browser-facing half of the PR bridge (cave-hlv.4). The Familiar Work Queue
// surface can't shell `gh`, so this route runs it server-side and hands the
// classified summaries to the client. It is the ONLY PR-truth source the queue
// UI reads — the client never invents PR state (per the epic's design note).
// The lists are cached for 60 seconds and `ageMs` says how old they are;
// `refresh=1` is the user asking for a new read.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const forbidden = rejectNonLocalRequest(req);
  if (forbidden) return forbidden;

  const url = new URL(req.url);
  const projectRoot = url.searchParams.get("projectRoot");
  if (!projectRoot) return NextResponse.json({ ok: false, error: "projectRoot is required" }, { status: 400 });
  const root = await resolveRepoRoot(projectRoot);
  if (!root.ok) {
    if ((root.error || "path not allowed") === "path not allowed") {
      return NextResponse.json({ ok: false, error: "path not allowed" }, { status: 403 });
    }
    return NextResponse.json({ ok: false, error: root.error }, { status: root.status });
  }

  const maxAgeMs = url.searchParams.get("refresh") === "1" ? QUEUE_REFRESH_MAX_AGE_MS : undefined;
  const { value: lists, readAtMs } = await readSharedPullRequests(root.repoRoot, { maxAgeMs });
  if (!lists.ok) return NextResponse.json({ ok: false, error: lists.error }, { status: lists.status });
  return NextResponse.json({
    ok: true,
    projectRoot: root.repoRoot,
    ageMs: Math.max(0, Date.now() - readAtMs),
    open: lists.open,
    merged: lists.merged,
  });
}
