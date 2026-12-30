/** What Cave saves in place of a tool request or result it won't show (#6064).
 *  Saved chats already hold these exact words, so they can't change. */
export const HELD_BACK_NOTES = {
  "too-large": "[tool payload omitted: disclosure limit exceeded]",
  "not-checked": "[tool payload omitted: could not safely inspect]",
} as const;

export type HeldBackReason = keyof typeof HELD_BACK_NOTES;

/** Why this text was held back, or null when it is the tool's own. */
export function heldBackReason(text: string | null | undefined): HeldBackReason | null {
  const note = text?.trim();
  return note === HELD_BACK_NOTES["too-large"] ? "too-large" : note === HELD_BACK_NOTES["not-checked"] ? "not-checked" : null;
}

export function heldBackMessage(what: "request" | "result", reason: HeldBackReason): string {
  return reason === "too-large"
    ? `This ${what} is too large to check for private details, so Cave doesn’t show it.`
    : `Cave couldn’t check this ${what} for private details, so it isn’t shown.`;
}
