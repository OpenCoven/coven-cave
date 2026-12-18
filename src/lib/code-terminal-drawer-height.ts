/**
 * Terminal drawer height for the Coding Desk (#5705).
 *
 * The drawer shipped with two fixed heights and a Taller/Shorter toggle. A
 * shell you read logs in wants the height YOU chose, kept between sessions
 * and reloads, and never taller than the room it opens over. The clamp is the
 * only rule with teeth: a stored height from a larger window must not swallow
 * the source viewer on a smaller one.
 */

export const CODE_TERMINAL_HEIGHT_STORAGE_KEY = "cave.code.terminal-height";
export const CODE_TERMINAL_MIN_HEIGHT_PX = 160;
/** The default before the work area is measured. */
export const CODE_TERMINAL_DEFAULT_HEIGHT_PX = 260;
export const CODE_TERMINAL_TALL_HEIGHT_PX = 460;
/** Until you choose a height, the drawer opens at this share of the work
 *  area (#6911): a fixed 260px left a 720px window's viewer 146px. */
export const CODE_TERMINAL_DEFAULT_FRACTION = 0.35;
/** The drawer may cover at most this much of the room. */
export const CODE_TERMINAL_MAX_FRACTION = 0.7;

export function clampCodeTerminalHeight(heightPx: number, roomHeightPx: number | null | undefined): number {
  const height = Number.isFinite(heightPx) ? heightPx : CODE_TERMINAL_DEFAULT_HEIGHT_PX;
  const max =
    roomHeightPx != null && roomHeightPx >= 0
      ? Math.floor(roomHeightPx * CODE_TERMINAL_MAX_FRACTION)
      : Number.POSITIVE_INFINITY;
  return Math.round(Math.min(max, Math.max(CODE_TERMINAL_MIN_HEIGHT_PX, height)));
}

/** The height the drawer opens at when none is remembered: a share of the
 *  measured work area (columns, bar and drawer together), or the fixed
 *  default while there is no measurement. */
export function defaultCodeTerminalHeight(workAreaHeightPx: number | null | undefined): number {
  if (workAreaHeightPx == null || !Number.isFinite(workAreaHeightPx) || workAreaHeightPx <= 0) {
    return CODE_TERMINAL_DEFAULT_HEIGHT_PX;
  }
  return Math.max(CODE_TERMINAL_MIN_HEIGHT_PX, Math.round(workAreaHeightPx * CODE_TERMINAL_DEFAULT_FRACTION));
}

export function isCodeTerminalTall(heightPx: number, roomHeightPx: number | null | undefined): boolean {
  return heightPx >= clampCodeTerminalHeight(CODE_TERMINAL_TALL_HEIGHT_PX, roomHeightPx);
}

/** The Taller/Shorter toggle: between the two presets, clamped to the room.
 *  The short preset is the drawer's default height, measured or fixed. */
export function toggleCodeTerminalHeight(
  heightPx: number,
  roomHeightPx: number | null | undefined,
  shortHeightPx: number = CODE_TERMINAL_DEFAULT_HEIGHT_PX,
): number {
  const tallHeight = clampCodeTerminalHeight(CODE_TERMINAL_TALL_HEIGHT_PX, roomHeightPx);
  if (heightPx < tallHeight) return tallHeight;
  const shortPreset = tallHeight > shortHeightPx
    ? shortHeightPx
    : CODE_TERMINAL_MIN_HEIGHT_PX;
  return clampCodeTerminalHeight(shortPreset, roomHeightPx);
}

/** The remembered height, or null when you never chose one (the drawer then
 *  opens at its measured default). */
export function readStoredCodeTerminalHeight(storage: Pick<Storage, "getItem"> | null | undefined): number | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(CODE_TERMINAL_HEIGHT_STORAGE_KEY);
    const parsed = raw == null ? Number.NaN : Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? clampCodeTerminalHeight(parsed, null) : null;
  } catch {
    return null;
  }
}

export function readCodeTerminalHeight(storage: Pick<Storage, "getItem"> | null | undefined): number {
  return readStoredCodeTerminalHeight(storage) ?? CODE_TERMINAL_DEFAULT_HEIGHT_PX;
}

export function writeCodeTerminalHeight(storage: Pick<Storage, "setItem"> | null | undefined, heightPx: number): void {
  if (!storage) return;
  try {
    storage.setItem(CODE_TERMINAL_HEIGHT_STORAGE_KEY, String(Math.round(heightPx)));
  } catch {
    /* private mode / quota — the height still applies for this session */
  }
}
