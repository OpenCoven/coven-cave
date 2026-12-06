import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { computeNextOccurrence, type Recurrence } from "@/lib/inbox-recurrence";
import type { DailyReportPayload } from "./daily-report-facts.ts";
import { caveHome } from "./coven-paths.ts";
import { writeJsonAtomic } from "./server/atomic-write.ts";
import { withCaveHomeReconciledStore } from "./server/cave-home-migration.ts";

const INBOX_PATH = path.join(/* turbopackIgnore: true */ caveHome(), "inbox.json");

export type ItemKind = "reminder" | "agent" | "response-needed" | "daily-summary" | "milestone";
export type ItemStatus = "pending" | "fired" | "snoozed" | "dismissed" | "done";

// Re-exported so existing consumers that say
// `import { Recurrence, computeNextOccurrence } from "@/lib/cave-inbox"`
// keep working. Definitions live in inbox-recurrence.ts (pure, no node:
// imports) so client components can reach them without dragging fs/promises
// into the browser bundle.
export { computeNextOccurrence };
export type { Recurrence };

export type LinkRef = {
  kind: "session" | "card" | "memory" | "url";
  ref: string;
};

export type InboxMedia = {
  kind: "summary-card";
  imageUrl: string;
  alt: string;
  stats: {
    reminders: number;
    responses: number;
    familiars: number;
    sessions: number;
    /** Optional day-in-review counts — absent on items generated before Phase B. */
    prsMerged?: number;
    cardsCompleted?: number;
  };
  generatedAt: string;
  /** Structured day-in-review facts, frozen per refresh. Absent on old items. */
  report?: DailyReportPayload | null;
  /** Familiar-written narrative layered on the facts (Phase C). */
  narrative?: {
    text: string;
    familiarId: string;
    /** Display name at generation time — survives familiar renames/deletes. */
    familiarName?: string;
    generatedAt: string;
    factsHash: string;
  } | null;
};

export type InboxItem = {
  id: string;
  kind: ItemKind;
  title: string;
  body?: string;
  status: ItemStatus;
  createdAt: string;
  updatedAt: string;
  fireAt?: string | null;
  allDay?: boolean;
  firedAt?: string | null;
  snoozeUntil?: string | null;
  recurrence: Recurrence;
  /**
   * The human phrase the schedule was created from ("every tuesday 4pm").
   * Provenance only — fireAt/recurrence stay the machine truth; editing
   * surfaces show the phrase so the plan round-trips in the user's words.
   */
  whenText?: string | null;
  source: "user" | "agent" | "system";
  familiarId?: string | null;
  sessionId?: string | null;
  link?: LinkRef | null;
  media?: InboxMedia | null;
  /**
   * Discriminator for machine-generated items (e.g. archive nudges). Absent on
   * human/user-created items. Lets producers dedup and resolve their own items
   * without brittle title matching. See `task-archive-nudge.ts`.
   */
  auto?: string | null;
  /** Stable event fingerprint for producers that update one parent-owned item. */
  autoRevision?: string | null;
  /** Explicit execution requests are not acknowledged by quiet parent saves. */
  autoRequest?: { runId: string; iteration?: number; revision: string };
  /**
   * When the user acknowledged this notification (bell "Mark all read",
   * opening the item). Absent/null = unread — so every pre-upgrade fired item
   * counts as unread, matching the old badge that counted all of them. The
   * scheduler clears it on (re)fire so a snoozed reminder demands attention
   * again.
   */
  readAt?: string | null;
  /**
   * Per-item delivery mute — quiets the toast/native-notification/sound for
   * this one reminder without touching the kind- or familiar-level mutes in
   * inbox-prefs.ts. The item still lists and still fires on schedule; only
   * the attention-grabbing moment is skipped. See workspace.tsx's isMuted.
   */
  muted?: boolean | null;
};

type InboxFile = {
  version: number;
  items: InboxItem[];
};

const storageErrors = {
  inbox_invalid: "Inbox data is invalid. Restore a valid inbox.json backup before changing reminders.",
  inbox_incompatible: "Inbox data was written by a newer version of Cave. Update Cave before changing reminders.",
  inbox_unavailable: "Inbox data could not be read. Check access to inbox.json, then try again.",
};

export class InboxStorageError extends Error {
  readonly code: keyof typeof storageErrors;

  constructor(code: keyof typeof storageErrors, options?: ErrorOptions) {
    super(storageErrors[code], options);
    this.name = "InboxStorageError";
    this.code = code;
  }
}

async function ensureDir() {
  await mkdir(path.dirname(INBOX_PATH), { recursive: true });
}

async function loadInboxUnlocked(): Promise<InboxFile> {
  let raw: string;
  try {
    raw = await readFile(INBOX_PATH, "utf8");
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") {
      return { version: 1, items: [] };
    }
    throw new InboxStorageError("inbox_unavailable", { cause });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new InboxStorageError("inbox_invalid", { cause });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new InboxStorageError("inbox_invalid");
  }
  const file = parsed as Partial<InboxFile>;
  if (typeof file.version === "number" && Number.isInteger(file.version) && file.version > 1) {
    throw new InboxStorageError("inbox_incompatible");
  }
  if (
    (file.version !== undefined && file.version !== 1)
    || !Array.isArray(file.items)
    || file.items.some((item) => !item || typeof item !== "object" || Array.isArray(item)
      || typeof item.id !== "string" || !item.id.trim())
  ) {
    throw new InboxStorageError("inbox_invalid");
  }
  // Retain unknown envelope and item fields when an ordinary mutation saves.
  return { ...file, version: file.version ?? 1, items: file.items };
}

async function saveInboxUnlocked(file: InboxFile): Promise<void> {
  await ensureDir();
  await writeJsonAtomic(INBOX_PATH, file);
}

export async function loadInbox(): Promise<InboxFile> {
  return withCaveHomeReconciledStore("cave-inbox.json", loadInboxUnlocked);
}

export function saveInbox(file: InboxFile): Promise<void> {
  return withCaveHomeReconciledStore("cave-inbox.json", () => saveInboxUnlocked(file));
}

// Serialize all read-modify-write sequences against the inbox file. Without
// this, two concurrent route handlers can each load N items, each remove
// their target, and each save N-1 — the last writer wins and the other
// deletion is lost. Attached to globalThis so the chain survives Next.js
// dev hot-reloads (same pattern as the scheduler singleton).
declare global {
  // eslint-disable-next-line no-var
  var __inboxWriteChain: Promise<unknown> | undefined;
}

export function withInboxLock<T>(
  fn: (store: { load: typeof loadInboxUnlocked; save: typeof saveInboxUnlocked }) => Promise<T>,
): Promise<T> {
  const prev = globalThis.__inboxWriteChain ?? Promise.resolve();
  const run = () => withCaveHomeReconciledStore(
    "cave-inbox.json",
    () => fn({ load: loadInboxUnlocked, save: saveInboxUnlocked }),
  );
  const next = prev.then(run, run);
  globalThis.__inboxWriteChain = next.catch(() => undefined);
  return next;
}

export type NewItemInput = {
  kind: ItemKind;
  title: string;
  body?: string;
  fireAt?: string | null;
  allDay?: boolean;
  recurrence?: Recurrence;
  whenText?: string | null;
  source?: "user" | "agent" | "system";
  familiarId?: string | null;
  sessionId?: string | null;
  link?: LinkRef | null;
  media?: InboxMedia | null;
  auto?: string | null;
};

export async function createItem(input: NewItemInput): Promise<InboxItem> {
  return withInboxLock(async () => {
    const file = await loadInboxUnlocked();
    const now = new Date().toISOString();
    const status: ItemStatus =
      (input.kind === "agent" || input.kind === "daily-summary" || input.kind === "milestone") &&
      !input.fireAt
        ? "fired"
        : "pending";
    const item: InboxItem = {
      id: crypto.randomUUID(),
      kind: input.kind,
      title: input.title.trim(),
      body: input.body?.trim() || undefined,
      status,
      createdAt: now,
      updatedAt: now,
      fireAt: input.fireAt ?? null,
      firedAt: status === "fired" ? now : null,
      snoozeUntil: null,
      ...(input.allDay !== undefined ? { allDay: input.allDay } : {}),
      recurrence: input.recurrence ?? { type: "none" },
      whenText: input.whenText ?? null,
      source: input.source ?? "user",
      familiarId: input.familiarId ?? null,
      sessionId: input.sessionId ?? null,
      link: input.link ?? null,
      media: input.media ?? null,
      auto: input.auto ?? null,
      readAt: null,
    };
    file.items.push(item);
    await saveInboxUnlocked(file);
    return item;
  });
}

export async function updateItem(
  id: string,
  patch: Partial<Omit<InboxItem, "id" | "createdAt">>,
): Promise<InboxItem | null> {
  return withInboxLock(async () => {
    const file = await loadInboxUnlocked();
    const idx = file.items.findIndex((i) => i.id === id);
    if (idx < 0) return null;
    const current = file.items[idx];
    const next: InboxItem = {
      ...current,
      ...patch,
      id: current.id,
      createdAt: current.createdAt,
      updatedAt: new Date().toISOString(),
    };
    file.items[idx] = next;
    await saveInboxUnlocked(file);
    return next;
  });
}

export async function deleteItem(id: string): Promise<boolean> {
  return withInboxLock(async () => {
    const file = await loadInboxUnlocked();
    const before = file.items.length;
    file.items = file.items.filter((i) => i.id !== id);
    if (file.items.length === before) return false;
    await saveInboxUnlocked(file);
    return true;
  });
}

export async function snoozeItem(
  id: string,
  untilIso: string,
): Promise<InboxItem | null> {
  return updateItem(id, { status: "pending", fireAt: untilIso, snoozeUntil: untilIso });
}

export async function markDone(id: string): Promise<InboxItem | null> {
  return updateItem(id, { status: "done" });
}

export async function dismissItem(id: string): Promise<InboxItem | null> {
  return updateItem(id, { status: "dismissed" });
}

export type FamiliarReminderEdit = {
  title?: string;
  body?: string | null;
  fireAt?: string;
};

/**
 * Mutate one path-scoped Familiar reminder inside the same lock that proves
 * its kind and owner. A read-then-update composition would leave a race where
 * another writer could reassign or replace the item between those operations.
 */
export async function updateFamiliarReminder(
  familiarId: string,
  id: string,
  patch: FamiliarReminderEdit,
): Promise<InboxItem | null> {
  return withInboxLock(async ({ load, save }) => {
    const file = await load();
    const index = file.items.findIndex(
      (item) => item.id === id && item.kind === "reminder" && item.familiarId === familiarId,
    );
    if (index < 0) return null;
    const current = file.items[index]!;
    const next: InboxItem = {
      ...current,
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(patch.body !== undefined ? { body: patch.body?.trim() || undefined } : {}),
      ...(patch.fireAt !== undefined
        ? { fireAt: patch.fireAt, snoozeUntil: null, status: "pending" as const }
        : {}),
      updatedAt: new Date().toISOString(),
      // These are stated again so no future spread may turn this helper into a
      // reassignment or general inbox mutation boundary.
      id: current.id,
      kind: "reminder",
      familiarId,
      createdAt: current.createdAt,
      recurrence: current.recurrence,
    };
    file.items[index] = next;
    await save(file);
    return next;
  });
}

export async function actOnFamiliarReminder(
  familiarId: string,
  id: string,
  action: "done" | "dismiss" | "snooze",
  snoozeUntil?: string,
): Promise<InboxItem | null> {
  return withInboxLock(async ({ load, save }) => {
    const file = await load();
    const index = file.items.findIndex(
      (item) => item.id === id && item.kind === "reminder" && item.familiarId === familiarId,
    );
    if (index < 0) return null;
    const current = file.items[index]!;
    const now = new Date().toISOString();
    const next: InboxItem = action === "snooze"
      ? {
          ...current,
          status: "pending",
          fireAt: snoozeUntil!,
          snoozeUntil,
          updatedAt: now,
        }
      : {
          ...current,
          status: action === "done" ? "done" : "dismissed",
          readAt: current.readAt ?? now,
          updatedAt: now,
        };
    file.items[index] = next;
    await save(file);
    return next;
  });
}

export async function deleteFamiliarReminder(
  familiarId: string,
  id: string,
): Promise<boolean> {
  return withInboxLock(async ({ load, save }) => {
    const file = await load();
    const index = file.items.findIndex(
      (item) => item.id === id && item.kind === "reminder" && item.familiarId === familiarId,
    );
    if (index < 0) return false;
    file.items.splice(index, 1);
    await save(file);
    return true;
  });
}

export type BulkAction = "read" | "unread" | "dismiss" | "restore" | "done" | "delete";

export type BulkResult = {
  updated: InboxItem[];
  deletedIds: string[];
};

/**
 * Which items `all: true` targets, per action. Read/unread/dismiss operate on
 * the fired notification stack (what the bell shows); done and delete are
 * destructive enough that callers must name ids explicitly — the route
 * enforces that, this map just documents the eligible set.
 */
function eligibleForAll(action: BulkAction, item: InboxItem): boolean {
  if (action === "read") return item.status === "fired" && !item.readAt;
  if (action === "unread") return item.status === "fired" && !!item.readAt;
  if (action === "dismiss") return item.status === "fired";
  return false;
}

/**
 * Apply one action to many items in a single locked load→save cycle. The old
 * bell "Clear all" fanned out N sequential POSTs — N file rewrites and N SSE
 * broadcasts racing each other; this is one write. Unknown ids are skipped
 * (an item deleted elsewhere mid-flight is not an error).
 */
export async function applyBulkAction(
  action: BulkAction,
  ids: string[] | null,
): Promise<BulkResult> {
  return withInboxLock(async () => {
    const file = await loadInboxUnlocked();
    const nowIso = new Date().toISOString();
    const idSet = ids ? new Set(ids) : null;
    const targeted = (item: InboxItem) =>
      idSet ? idSet.has(item.id) : eligibleForAll(action, item);

    const updated: InboxItem[] = [];
    const deletedIds: string[] = [];

    if (action === "delete") {
      file.items = file.items.filter((item) => {
        if (!targeted(item)) return true;
        deletedIds.push(item.id);
        return false;
      });
    } else {
      file.items = file.items.map((item) => {
        if (!targeted(item)) return item;
        let next: InboxItem;
        if (action === "read") {
          if (item.readAt) return item;
          next = { ...item, readAt: nowIso, updatedAt: nowIso };
        } else if (action === "unread") {
          if (!item.readAt) return item;
          next = { ...item, readAt: null, updatedAt: nowIso };
        } else if (action === "restore") {
          // Undo of a dismiss: back onto the fired stack. Only a dismissed
          // item moves; a done, pending or already-fired one is left alone.
          if (item.status !== "dismissed") return item;
          next = { ...item, status: "fired", updatedAt: nowIso };
        } else {
          // dismiss | done — terminal states imply the item was seen.
          const status: ItemStatus = action === "dismiss" ? "dismissed" : "done";
          if (item.status === status) return item;
          next = { ...item, status, readAt: item.readAt ?? nowIso, updatedAt: nowIso };
        }
        updated.push(next);
        return next;
      });
    }

    if (updated.length > 0 || deletedIds.length > 0) await saveInboxUnlocked(file);
    return { updated, deletedIds };
  });
}

export { INBOX_PATH };
