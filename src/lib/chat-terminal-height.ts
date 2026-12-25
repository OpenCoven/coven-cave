/**
 * Height of the terminal under a chat (#7104 part 4).
 *
 * The height you choose is remembered, but the message box always wins: the
 * terminal only gets the room left after the composer and a little of the
 * conversation above it.
 */

export const CHAT_TERMINAL_HEIGHT_STORAGE_KEY = "cave.chat.terminal-height";
export const CHAT_TERMINAL_MIN_HEIGHT_PX = 96;
/** Kept above the composer: the chat's header and a few lines of the reply. */
export const CHAT_TERMINAL_RESERVE_PX = 96;
const STEP_PX = 16;
const BIG_STEP_PX = 64;

type Reader = Pick<Storage, "getItem"> | null | undefined;
type Writer = Pick<Storage, "setItem"> | null | undefined;
type Remover = Pick<Storage, "removeItem"> | null | undefined;

/** The most the terminal may take of the column it shares with the chat. */
export function chatTerminalRoom({ columnPx, chromePx, composerPx }: {
  columnPx: number;
  /** Rows in the column that are neither chat nor terminal: the status bar. */
  chromePx: number;
  composerPx: number;
}): number {
  return Math.max(0, Math.floor(columnPx - chromePx - composerPx - CHAT_TERMINAL_RESERVE_PX));
}

export function clampChatTerminalHeight(heightPx: number, roomPx: number | null): number {
  const height = Math.max(CHAT_TERMINAL_MIN_HEIGHT_PX, heightPx);
  return Math.round(roomPx === null ? height : Math.min(height, roomPx));
}

/** Until you choose one: 30% of the window, as it always opened. */
export function defaultChatTerminalHeight(windowHeightPx: number): number {
  return Math.round(Math.min(384, Math.max(128, windowHeightPx * 0.3)));
}

/** The height a key on the resize handle asks for, or null for other keys. */
export function chatTerminalKeyHeight(
  event: { key: string; shiftKey: boolean },
  heightPx: number,
  roomPx: number | null,
): number | null {
  const step = event.shiftKey ? BIG_STEP_PX : STEP_PX;
  switch (event.key) {
    case "ArrowUp": return clampChatTerminalHeight(heightPx + step, roomPx);
    case "ArrowDown": return clampChatTerminalHeight(heightPx - step, roomPx);
    case "Home": return clampChatTerminalHeight(CHAT_TERMINAL_MIN_HEIGHT_PX, roomPx);
    case "End": return roomPx === null ? null : clampChatTerminalHeight(roomPx, roomPx);
    default: return null;
  }
}

/** The height you chose, or null when you never did. */
export function readChatTerminalHeight(storage: Reader): number | null {
  try {
    const parsed = Number.parseInt(storage?.getItem(CHAT_TERMINAL_HEIGHT_STORAGE_KEY) ?? "", 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function writeChatTerminalHeight(storage: Writer, heightPx: number): void {
  try {
    storage?.setItem(CHAT_TERMINAL_HEIGHT_STORAGE_KEY, String(Math.round(heightPx)));
  } catch {
    /* blocked storage: the height still applies until the page closes */
  }
}

export function clearChatTerminalHeight(storage: Remover): void {
  try {
    storage?.removeItem(CHAT_TERMINAL_HEIGHT_STORAGE_KEY);
  } catch {
    /* blocked storage: nothing was kept */
  }
}
