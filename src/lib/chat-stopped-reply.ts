// A reply the person stopped themselves (#7104). Their own Stop is not an
// error: it says so plainly, and the chat offers to go on from there.

/** What the server saves for a reply stopped before any text arrived. */
export const STOPPED_REPLY_MARKER = "(cancelled)";
/** What the transcript shows instead of that marker. */
export const STOPPED_BEFORE_REPLY = "You stopped this before a reply came back.";
/** The one message Continue sends. It asks again for nothing that finished. */
export const CONTINUE_STOPPED_REPLY = "Continue from where you stopped.";
/** The progress step that records the stop. */
export const STOPPED_STEP_ID = "cancelled";
export const STOPPED_STEP_LABEL = "You stopped this reply";

/** A stopped reply's text as a reader sees it. Any other text is untouched. */
export function stoppedReplyText(text: string, stopped: boolean): string {
  const said = text.trim();
  return stopped && (!said || said === STOPPED_REPLY_MARKER) ? STOPPED_BEFORE_REPLY : text;
}

type StoppableTurn = { id: string; role: string; pending?: boolean; lifecycle?: string };

/** The stopped reply Continue belongs to: the chat's last turn, saved, and idle. */
export function canContinueStoppedReply(
  turns: readonly StoppableTurn[],
  turn: StoppableTurn,
  chat: { busy: boolean; readOnly: boolean; saved: boolean },
): boolean {
  return !chat.busy && !chat.readOnly && chat.saved && turn.role === "assistant" && !turn.pending
    && turn.lifecycle === "cancelled" && turns.at(-1)?.id === turn.id;
}
