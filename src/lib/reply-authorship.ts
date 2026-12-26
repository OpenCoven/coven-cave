/** What a check of a reply's authorship can say when nothing is confirmed
 *  (#7104). Each names the reason Cave has, not a bare "Unverified". */
export const AUTHOR_UNCONFIRMED = "Cave couldn’t confirm who wrote this.";
export const AUTHOR_TEXT_DIFFERS = "This text doesn’t match what was recorded, so Cave can’t confirm who wrote it.";
export const AUTHOR_OLDER_THAN_RECORDS = "This reply is older than Coven’s authorship records, so Cave can’t confirm who wrote it.";
export const AUTHOR_CHECK_FAILED = "Cave couldn’t check just now. Try again.";

const NOT_CONFIRMED: ReadonlySet<string> = new Set([
  AUTHOR_UNCONFIRMED, AUTHOR_TEXT_DIFFERS, AUTHOR_OLDER_THAN_RECORDS, AUTHOR_CHECK_FAILED,
]);

export function authorConfirmed(description: string): boolean {
  return Boolean(description) && !NOT_CONFIRMED.has(description);
}

/** Cave's own note after a refusal ended the turn (agyRefusalEndedTurnText). */
const ENDED_WITHOUT_REPLY = /^_[^\n]+, so it stopped without a reply\._$/;

/** Whether a turn holds a reply someone wrote, so its author can be checked.
 *  A stopped, failed, refused or empty turn holds Cave's words, or none. */
export function hasCheckableAuthor(turn: { role: string; text: string; pending?: boolean; error?: boolean; lifecycle?: string }): boolean {
  const text = turn.text.trim();
  return turn.role === "assistant" && !turn.pending && !turn.error && Boolean(text)
    && turn.lifecycle !== "cancelled" && turn.lifecycle !== "failed" && !ENDED_WITHOUT_REPLY.test(text);
}
