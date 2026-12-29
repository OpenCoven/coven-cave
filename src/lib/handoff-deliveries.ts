// Where a handoff was sent, keyed by the document's content digest so every
// card showing the same handoff agrees.
//
// The server keeps the record and refuses a repeat (#6630). Before that, each
// device kept its own list. Those older notes are still read, because the
// server never heard about the sends they describe, but nothing adds to them.

export const HANDOFF_DELIVERIES_KEY = "cave:handoff-deliveries:v1";
const MAX_PER_DOCUMENT = 12;

export type HandoffDelivery = {
  familiarId: string;
  familiarName: string;
  projectRoot: string;
  projectName: string;
  /** ISO timestamp of the send. */
  sentAt: string;
  /** The chat it was delivered to, or null once that chat was deleted. Absent
   *  on a device's older note, which never knew the chat. */
  sessionId?: string | null;
};

/** One delivery as GET /api/chat/handoffs reports it. */
export type HandoffDeliveryRecord = {
  familiarId: string;
  projectRoot: string;
  sessionId: string | null;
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

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** This device's older notes about a handoff. */
export function notedHandoffDeliveries(digest: string): HandoffDelivery[] {
  try {
    return parseHandoffLedger(storage()?.getItem(HANDOFF_DELIVERIES_KEY) ?? null)[digest] ?? [];
  } catch {
    return [];
  }
}

/** The server's answer, or null when it isn't one. */
export function parseHandoffDeliveryRecords(payload: unknown): HandoffDeliveryRecord[] | null {
  const answer = payload as { ok?: unknown; deliveries?: unknown } | null;
  if (answer?.ok !== true || !Array.isArray(answer.deliveries)) return null;
  return (answer.deliveries as Array<HandoffDeliveryRecord | null>).filter((entry): entry is HandoffDeliveryRecord =>
    typeof entry?.familiarId === "string" &&
    typeof entry.projectRoot === "string" &&
    (entry.sessionId === null || typeof entry.sessionId === "string") &&
    typeof entry.sentAt === "string" &&
    !Number.isNaN(Date.parse(entry.sentAt)));
}

const withoutTrailingSlash = (root: string) => root.replace(/[\\/]+$/, "");

/** Both records as one list, oldest first. The server's word wins. */
export function mergeHandoffDeliveries(
  noted: readonly HandoffDelivery[],
  records: readonly HandoffDeliveryRecord[],
  familiars: readonly { id: string; display_name?: string; name?: string }[],
): HandoffDelivery[] {
  const recorded = records.map((record): HandoffDelivery => {
    const familiar = familiars.find((entry) => entry.id === record.familiarId);
    return {
      familiarId: record.familiarId,
      familiarName: familiar?.display_name?.trim() || familiar?.name?.trim() || record.familiarId,
      projectRoot: record.projectRoot,
      projectName: withoutTrailingSlash(record.projectRoot).split(/[\\/]/).at(-1) || record.projectRoot,
      sentAt: record.sentAt,
      sessionId: record.sessionId,
    };
  });
  const older = noted.filter((note) => !recorded.some((entry) =>
    entry.familiarId === note.familiarId &&
    withoutTrailingSlash(entry.projectRoot) === withoutTrailingSlash(note.projectRoot)));
  return [...older, ...recorded].sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt));
}
