// Device-local record of handoffs sent from a chat to another familiar.
//
// The receiving chat is the durable record of what was delivered; this list
// only lets the source card say "Sent to Echo" and warn before the same
// document goes to the same familiar twice. Keyed by the document's content
// digest, so every card showing the same handoff agrees.

export const HANDOFF_DELIVERIES_KEY = "cave:handoff-deliveries:v1";
export const HANDOFF_DELIVERIES_EVENT = "cave:handoff-deliveries-changed";
const MAX_DOCUMENTS = 200;
const MAX_PER_DOCUMENT = 12;

export type HandoffDelivery = {
  familiarId: string;
  familiarName: string;
  projectRoot: string;
  projectName: string;
  /** ISO timestamp of the send. */
  sentAt: string;
};

type Ledger = Record<string, HandoffDelivery[]>;

function isDelivery(value: unknown): value is HandoffDelivery {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.familiarId === "string" &&
    typeof entry.familiarName === "string" &&
    typeof entry.projectRoot === "string" &&
    typeof entry.projectName === "string" &&
    typeof entry.sentAt === "string" &&
    !Number.isNaN(Date.parse(entry.sentAt))
  );
}

/** Parse a stored ledger, dropping anything malformed instead of failing. */
export function parseHandoffLedger(raw: string | null): Ledger {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const ledger: Ledger = {};
  for (const [digest, entries] of Object.entries(parsed as Record<string, unknown>)) {
    if (!Array.isArray(entries)) continue;
    const valid = entries.filter(isDelivery);
    if (valid.length > 0) ledger[digest] = valid.slice(-MAX_PER_DOCUMENT);
  }
  return ledger;
}

/** Add a delivery, newest last, keeping the ledger bounded. Pure. */
export function withHandoffDelivery(ledger: Ledger, digest: string, delivery: HandoffDelivery): Ledger {
  const next: Ledger = { ...ledger, [digest]: [...(ledger[digest] ?? []), delivery].slice(-MAX_PER_DOCUMENT) };
  const digests = Object.keys(next);
  if (digests.length <= MAX_DOCUMENTS) return next;
  const newestFirst = digests
    .map((key) => ({ key, at: Date.parse(next[key].at(-1)?.sentAt ?? "") || 0 }))
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_DOCUMENTS);
  return Object.fromEntries(newestFirst.map(({ key }) => [key, next[key]]));
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

let cachedRaw: string | null | undefined;
let cachedLedger: Ledger = {};

function readLedger(): Ledger {
  const raw = storage()?.getItem(HANDOFF_DELIVERIES_KEY) ?? null;
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedLedger = parseHandoffLedger(raw);
  }
  return cachedLedger;
}

const EMPTY: readonly HandoffDelivery[] = Object.freeze([]);

export function handoffDeliveriesFor(digest: string): readonly HandoffDelivery[] {
  return readLedger()[digest] ?? EMPTY;
}

/** Record a send. Returns false when this device cannot keep the record. */
export function recordHandoffDelivery(digest: string, delivery: HandoffDelivery): boolean {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(HANDOFF_DELIVERIES_KEY, JSON.stringify(withHandoffDelivery(readLedger(), digest, delivery)));
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(HANDOFF_DELIVERIES_EVENT));
  return true;
}

/** useSyncExternalStore subscription: same-tab sends and other windows. */
export function subscribeHandoffDeliveries(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === HANDOFF_DELIVERIES_KEY) onChange();
  };
  window.addEventListener(HANDOFF_DELIVERIES_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(HANDOFF_DELIVERIES_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}
