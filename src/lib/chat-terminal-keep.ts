/**
 * Shells opened from a chat's own terminal (#7104 part 4).
 *
 * The chat footer, the task view's rail and the Coding Desk's first pane all
 * show one `cave.rail.<session>` shell. The task view stops it on close, and
 * the desk stops the least recently used past its cap. Neither may stop one
 * the person opened in the chat, where a command may still be running.
 */
const STORAGE_KEY = "cave.chat.terminal-kept";
let kept: Set<string> | null = null;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function threads(): Set<string> {
  if (kept) return kept;
  try {
    const parsed = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? "[]") as unknown;
    kept = new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : []);
  } catch {
    kept = new Set();
  }
  return kept;
}

export function keepChatTerminal(sessionId: string): void {
  const threadId = `cave.rail.${sessionId}`;
  if (threads().has(threadId)) return;
  threads().add(threadId);
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify([...threads()]));
  } catch {
    /* blocked storage: this page still remembers */
  }
}

export function chatTerminalKept(threadId: string): boolean {
  return threads().has(threadId);
}

export function resetChatTerminalKeepForTests(): void {
  kept = null;
}
