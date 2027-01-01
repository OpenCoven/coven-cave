import type { SessionOrigin, SessionRow } from "@/lib/types";
import type { IconName } from "@/lib/icon";

const ACTIVE_SESSION_ORIGINS = new Set<SessionOrigin>([
  "chat",
  "mention",
  "board",
  "cron",
  "heartbeat",
  "call",
  "canvas",
  "journal",
  "enhance",
]);

export function isActiveSessionOrigin(value: unknown): value is SessionOrigin {
  return typeof value === "string" && ACTIVE_SESSION_ORIGINS.has(value as SessionOrigin);
}

export const ORIGIN_LABEL: Record<SessionOrigin, string> = {
  chat: "chat",
  flow: "flow",
  mention: "mention",
  board: "board",
  cron: "cron",
  heartbeat: "heartbeat",
  call: "call",
  canvas: "canvas",
  journal: "journal",
  enhance: "enhance",
};

export const ORIGIN_ICON: Record<SessionOrigin, IconName> = {
  chat: "ph:chat-circle-dots-fill",
  flow: "ph:tree-structure",
  mention: "ph:at",
  board: "ph:kanban",
  cron: "ph:alarm-fill",
  heartbeat: "ph:heartbeat",
  call: "ph:magic-wand-fill",
  canvas: "ph:paint-brush",
  journal: "ph:book-open",
  enhance: "ph:sparkle",
};

/**
 * Best-effort origin inference for an existing daemon session that has no
 * explicit `origin` metadata. The daemon doesn't yet record provenance, so
 * Cave guesses from harness name + title conventions and defaults to `chat`
 * (the overwhelmingly common case). When the daemon gains an origin field
 * this stays as a fallback only.
 *
 * Pure function so it stays trivially testable.
 */
export function inferOrigin(
  s: Pick<SessionRow, "harness" | "title">,
): SessionOrigin {
  const h = (s.harness ?? "").toLowerCase();
  if (h === "cron" || h.startsWith("cron:")) return "cron";
  if (h === "heartbeat" || h.startsWith("heartbeat:")) return "heartbeat";

  const title = (s.title ?? "").trim();
  const lower = title.toLowerCase();
  if (lower.startsWith("[cron]")) return "cron";
  if (lower.startsWith("[heartbeat]")) return "heartbeat";
  if (lower.startsWith("[board]") || lower.startsWith("board:")) return "board";
  if (lower.startsWith("[call]") || /^(?:(?:voice|incoming|missed) )?call from \S+$/.test(lower)) return "call";
  if (title.startsWith("@")) return "mention";

  return "chat";
}
