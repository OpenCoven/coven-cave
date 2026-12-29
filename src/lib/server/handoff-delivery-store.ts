import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { loadState } from "../cave-config.ts";
import { loadConversation } from "../cave-conversations.ts";
import { normalizeProjectRoot } from "../cave-projects-types.ts";
import { caveHome } from "../coven-paths.ts";
import { writeJsonAtomic } from "./atomic-write.ts";
import { hasActiveChatRun } from "./chat-stop-registry.ts";
import { withProcessIntentLock } from "./process-intent-lock.ts";

/**
 * Which chat each handoff was delivered to (#6630).
 *
 * One handoff goes to one familiar in one project at most once. The chat's id
 * is reserved here, under a lock every Cave server process shares, before
 * anything runs. A repeat from any device finds that reservation and gets the
 * original chat back.
 *
 * The saved conversation is the proof of delivery, not this file: a
 * reservation whose send never started anything is free to be used again.
 */

export type HandoffKey = { digest: string; familiarId: string; projectRoot: string };

type Reservation = HandoffKey & { sessionId: string; reservedAt: string; pid: number };

type Store = { version: 1; deliveries: Reservation[] };

/** `sessionId` is null once the person deleted the receiving chat. */
export type HandoffDeliveryRecord = {
  familiarId: string;
  projectRoot: string;
  sessionId: string | null;
  sentAt: string;
};

export type HandoffClaim =
  | { kind: "claimed"; sessionId: string }
  | { kind: "delivered"; sessionId: string | null; sentAt: string };

/** How long another server process may take to save the chat it reserved. */
const OTHER_PROCESS_START_MS = 2 * 60_000;

/** The content key the handoff card computes (see handoffDigest). */
export function isHandoffDigest(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-z]{1,32}$/.test(value);
}

function storePath(): string {
  return path.join(/* turbopackIgnore: true */ caveHome(), "handoff-deliveries.json");
}

async function readStore(): Promise<Store> {
  let raw: string;
  try {
    raw = await readFile(/* turbopackIgnore: true */ storePath(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, deliveries: [] };
    throw error;
  }
  const store = JSON.parse(raw) as Store;
  if (store?.version !== 1 || !Array.isArray(store.deliveries)) throw new Error("Invalid handoff delivery store");
  return store;
}

async function writeStore(store: Store): Promise<void> {
  await mkdir(/* turbopackIgnore: true */ caveHome(), { recursive: true });
  await writeJsonAtomic(storePath(), store);
}

function withStoreLock<T>(work: () => Promise<T>): Promise<T> {
  const intentsDirectory = path.join(/* turbopackIgnore: true */ caveHome(), "locks", "handoff-deliveries");
  return withProcessIntentLock({ intentsDirectory, timeoutMs: 5_000, label: "handoff delivery" }, work);
}

/** What became of a reservation, or null when it never delivered anything. */
async function deliveryOf(entry: Reservation): Promise<HandoffDeliveryRecord | null> {
  const record = {
    familiarId: entry.familiarId, projectRoot: entry.projectRoot,
    sessionId: entry.sessionId, sentAt: entry.reservedAt,
  };
  if ((await loadState()).sessionSacrificed[entry.sessionId]) return { ...record, sessionId: null };
  if (await loadConversation(entry.sessionId)) return record;
  if (hasActiveChatRun(entry.sessionId)) return record;
  const startingElsewhere = entry.pid !== process.pid
    && Date.now() - Date.parse(entry.reservedAt) < OTHER_PROCESS_START_MS;
  return startingElsewhere ? record : null;
}

/**
 * Reserve the one chat this handoff may start, or return the original.
 *
 * `begin` must register the run for the reserved chat and say whether it
 * could. It runs under the lock, so a second send can't slip in between the
 * reservation and the run it is for.
 */
export async function claimHandoffDelivery(
  key: HandoffKey,
  begin: (sessionId: string) => boolean,
): Promise<HandoffClaim> {
  const projectRoot = normalizeProjectRoot(key.projectRoot);
  return withStoreLock(async () => {
    const store = await readStore();
    const existing = store.deliveries.find((entry) =>
      entry.digest === key.digest && entry.familiarId === key.familiarId && entry.projectRoot === projectRoot);
    const delivered = existing ? await deliveryOf(existing) : null;
    if (delivered) return { kind: "delivered", sessionId: delivered.sessionId, sentAt: delivered.sentAt };
    const entry: Reservation = {
      digest: key.digest, familiarId: key.familiarId, projectRoot,
      sessionId: randomUUID(), reservedAt: new Date().toISOString(), pid: process.pid,
    };
    if (!begin(entry.sessionId)) throw new Error("The handoff's chat could not be registered");
    await writeStore({ version: 1, deliveries: [...store.deliveries.filter((other) => other !== existing), entry] });
    return { kind: "claimed", sessionId: entry.sessionId };
  });
}

/** Give back a reservation whose send was refused before anything started. */
export async function releaseHandoffDelivery(sessionId: string): Promise<void> {
  await withStoreLock(async () => {
    const store = await readStore();
    const deliveries = store.deliveries.filter((entry) => entry.sessionId !== sessionId);
    if (deliveries.length === store.deliveries.length || await loadConversation(sessionId)) return;
    await writeStore({ version: 1, deliveries });
  });
}

/** Everywhere this handoff was delivered, oldest first. */
export async function listHandoffDeliveries(digest: string): Promise<HandoffDeliveryRecord[]> {
  const store = await readStore();
  const found = await Promise.all(store.deliveries.filter((entry) => entry.digest === digest).map(deliveryOf));
  return found.filter((record) => record !== null);
}

/** Read an archived record, or fail before anything is restored. */
export function parseHandoffDeliveriesBackup(data: Uint8Array): Store {
  const invalid = () => new Error("backup archive handoff deliveries are invalid");
  let store: Store;
  try {
    store = JSON.parse(Buffer.from(data).toString("utf8"));
  } catch {
    throw invalid();
  }
  const text = (value: unknown) => typeof value === "string" && value !== "";
  if (store?.version !== 1 || !Array.isArray(store.deliveries) || !store.deliveries.every((entry) =>
    entry && isHandoffDigest(entry.digest) && text(entry.familiarId) && text(entry.projectRoot) &&
    text(entry.sessionId) && text(entry.reservedAt) && !Number.isNaN(Date.parse(entry.reservedAt)))) {
    throw invalid();
  }
  return store;
}

/** Add archived deliveries. One made since the backup is kept: forgetting it
 *  would let the same handoff be delivered again. */
export async function restoreHandoffDeliveries(restored: Store): Promise<void> {
  await withStoreLock(async () => {
    const live = await readStore().catch((): Store => ({ version: 1, deliveries: [] }));
    const keyOf = (entry: Reservation) => JSON.stringify([entry.digest, entry.familiarId, entry.projectRoot]);
    const known = new Set(live.deliveries.map(keyOf));
    const older = restored.deliveries.filter((entry) => !known.has(keyOf(entry)));
    await writeStore({ version: 1, deliveries: [...older, ...live.deliveries] });
  });
}
