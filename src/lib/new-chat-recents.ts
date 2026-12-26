import type { SessionRow } from "./types.ts";

/** A chat on the start page, standing in for any older ones with its name. */
export type NewChatRecent = { session: SessionRow; earlier: number };

/**
 * Newest first, with repeats of the same name and familiar folded into the
 * newest one, so a run that wakes every hour takes one row rather than all of
 * them. Chats without a name never fold: they are different chats that nobody
 * has named yet.
 */
export function newChatRecents(sessions: readonly SessionRow[], limit: number): NewChatRecent[] {
  const recents: NewChatRecent[] = [];
  const byName = new Map<string, NewChatRecent>();
  for (const session of sessions) {
    const title = (session.title ?? "").trim().toLowerCase();
    const name = title && title !== "new chat" ? JSON.stringify([session.familiarId ?? null, title]) : null;
    const newest = name ? byName.get(name) : undefined;
    if (newest) {
      newest.earlier += 1;
      continue;
    }
    const recent = { session, earlier: 0 };
    recents.push(recent);
    if (name) byName.set(name, recent);
  }
  return recents.slice(0, limit);
}
