import type { SessionRow } from "../../src/lib/types.ts";

/** A finished chat, with whatever the test needs changed. */
export const sessionRow = (over: Partial<SessionRow> = {}): SessionRow => ({
  id: "session-1",
  project_root: "/work",
  harness: "claude",
  title: "A chat",
  status: "completed",
  exit_code: 0,
  archived_at: null,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  attention: { state: "none", since: null, reason: null },
  ...over,
});
