import type { SessionRow } from "../types.ts";

export function rightChatSessionRow(
  id: string,
  overrides: Partial<SessionRow> & Pick<SessionRow, "created_at" | "updated_at" | "familiarId">,
): SessionRow {
  return {
    id,
    project_root: "/work/right-chat",
    harness: "codex",
    title: id,
    status: "completed",
    exit_code: null,
    archived_at: null,
    attention: { state: "none", since: null, reason: null },
    origin: "chat",
    hasLocalConversation: false,
    ...overrides,
  };
}
