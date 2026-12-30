/**
 * Where a person was reading in each chat (#6069).
 *
 * Leaving a chat while scrolled up saves the first message in view and how far
 * it sat from the top; opening the chat again returns there. A chat left at its
 * newest message has no place and opens at the bottom. Places live in memory
 * for as long as Cave stays open, and hold no message text.
 */
export type ReadingPlace = {
  turnId: string;
  /** Position in the open branch, for a message whose id changed when its reply was saved. */
  index: number;
  /** Pixels from the top of the transcript's viewport to the message; negative when it starts above. */
  offset: number;
  foldOpen: boolean;
  /** The newest reply seen before leaving, so only later content counts as new. */
  seenTurnId: string | null;
  seenLength: number;
};

const MAX_PLACES = 200;
const places = new Map<string, ReadingPlace>();

export function saveReadingPlace(sessionId: string, place: ReadingPlace): void {
  places.delete(sessionId);
  places.set(sessionId, place);
  if (places.size > MAX_PLACES) places.delete(places.keys().next().value!);
}

export function readReadingPlace(sessionId: string | null): ReadingPlace | null {
  return sessionId ? places.get(sessionId) ?? null : null;
}

export function forgetReadingPlace(sessionId: string): void {
  places.delete(sessionId);
}

/**
 * The message to return to: its id, `undefined` while the chat is still
 * loading, or null once it has loaded without that message.
 */
export function resolveReadingTurn(
  place: ReadingPlace,
  path: readonly { id: string }[],
  loaded: boolean,
): string | null | undefined {
  if (path.some((turn) => turn.id === place.turnId)) return place.turnId;
  return loaded ? path[place.index]?.id ?? null : undefined;
}
