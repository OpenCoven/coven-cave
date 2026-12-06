import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { loadConversationCached } from "../cave-conversations.ts";
import { loadProjects } from "../cave-projects.ts";
import { caveHome } from "../coven-paths.ts";
import { reconcileGroupReply, type GroupReplyRecovery } from "../group-chat-recovery.ts";
import { TRANSCRIPT_CAP, type CovenGroup, type GroupReply, type GroupUserTurn } from "../group-chat.ts";
import { effectiveProjectAccess, loadProjectPermissions } from "../project-permissions.ts";
import { writeJsonAtomic } from "./atomic-write.ts";
import { getRunBufferStatus } from "./chat-stream-buffer.ts";
import { withProcessIntentLock } from "./process-intent-lock.ts";

export type RoomMetadata = Omit<CovenGroup, "sessions" | "projectId"> & { projectId: string };

type Dispatch = {
  replyId: string;
  familiarId: string;
  runId: string;
  sessionId: string;
  createdAt: string;
  claimedAt?: string;
  rejection?: string;
};

type Exchange = {
  user: GroupUserTurn;
  projectId: string;
  familiarIds: string[];
  replies: Dispatch[];
};

type Room = {
  metadata: RoomMetadata;
  exchanges: Exchange[];
  revision: number;
  deleted?: true;
};

type Store = { version: 1; rooms: Room[] };

type GroupAuthority = Awaited<ReturnType<typeof groupAuthority>>;

const ADMISSION_GRACE_MS = 15_000;
const ROOM_STORE_VERSION = 1;

export class GroupChatStoreError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "GroupChatStoreError";
  }
}

async function readStore(): Promise<Store> {
  const file = path.join(/* turbopackIgnore: true */ caveHome(), "group-chat-rooms.json");
  let raw;
  try {
    raw = await readFile(/* turbopackIgnore: true */ file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: ROOM_STORE_VERSION, rooms: [] };
    throw error;
  }
  const store: Store = JSON.parse(raw);
  if (store?.version !== ROOM_STORE_VERSION || !Array.isArray(store.rooms)) {
    throw new Error("Invalid Group Chat store");
  }
  return store;
}

async function mutateStore<T>(mutate: (store: Store) => Promise<T>): Promise<T> {
  const home = caveHome();
  const intentsDirectory = path.join(/* turbopackIgnore: true */ home, "locks", "group-chat");
  return withProcessIntentLock({ intentsDirectory, timeoutMs: 5_000, label: "Group Chat" }, async () => {
    const store = await readStore();
    const result = await mutate(store);
    await mkdir(/* turbopackIgnore: true */ home, { recursive: true });
    await writeJsonAtomic(path.join(/* turbopackIgnore: true */ home, "group-chat-rooms.json"), store);
    return result;
  });
}

async function groupAuthority() {
  const [projects, permissions] = await Promise.all([loadProjects(), loadProjectPermissions()]);
  return { projects, permissions };
}

function authorize(
  authority: GroupAuthority,
  projectId: string,
  familiarIds: readonly string[],
) {
  const project = authority.projects.find(item => item.id === projectId);
  if (!project || !familiarIds.length) return null;
  const levels = familiarIds.map(id => effectiveProjectAccess(authority.permissions, id, projectId).level);
  if (levels.some(level => !level)) return null;
  return { project, permissionMode: levels.every(level => level === "write") ? "full" as const : "read" as const };
}

function requireRoom(store: Store, id: string): Room {
  const room = store.rooms.find(item => item.metadata.id === id && !item.deleted);
  if (!room) throw new GroupChatStoreError(404, "Group Chat room is unavailable.");
  return room;
}

function requireAccess(authority: GroupAuthority, projectId: string, familiarIds: readonly string[]) {
  const access = authorize(authority, projectId, familiarIds);
  if (!access) throw new GroupChatStoreError(404, "Group Chat room is unavailable.");
  return access;
}

export async function saveGroupRoom(metadata: RoomMetadata, expectedRevision: number | null) {
  return mutateStore(async store => {
    const authority = await groupAuthority();
    requireAccess(authority, metadata.projectId, metadata.familiarIds);
    const room = store.rooms.find(item => item.metadata.id === metadata.id);
    if (!room) {
      if (expectedRevision !== null) throw new GroupChatStoreError(409, "Reload this room and try again.");
      const created = { metadata, exchanges: [], revision: 1 };
      store.rooms.push(created);
      return created.revision;
    }
    if (room.deleted) throw new GroupChatStoreError(404, "Group Chat room is unavailable.");
    requireAccess(authority, room.metadata.projectId, room.metadata.familiarIds);
    if (room.revision !== expectedRevision) throw new GroupChatStoreError(409, "Reload this room and try again.");
    room.metadata = metadata;
    return ++room.revision;
  });
}

export async function deleteGroupRoom(id: string, expectedRevision: number) {
  return mutateStore(async store => {
    const room = requireRoom(store, id);
    requireAccess(await groupAuthority(), room.metadata.projectId, room.metadata.familiarIds);
    if (room.revision !== expectedRevision) throw new GroupChatStoreError(409, "Reload this room and try again.");
    room.deleted = true;
    room.exchanges = [];
    ++room.revision;
  });
}

function groupSessions(room: Room, authority: GroupAuthority) {
  const sessions: Record<string, string> = Object.create(null);
  for (const exchange of room.exchanges) {
    if (exchange.projectId !== room.metadata.projectId || !authorize(authority, exchange.projectId, exchange.familiarIds)) continue;
    for (const reply of exchange.replies) {
      if (reply.claimedAt && room.metadata.familiarIds.includes(reply.familiarId)) sessions[reply.familiarId] = reply.sessionId;
    }
  }
  return sessions;
}

export async function reserveGroupTurn(
  id: string,
  expectedRevision: number,
  user: GroupUserTurn,
  recipients: readonly { replyId: string; familiarId: string }[],
) {
  return mutateStore(async store => {
    const room = requireRoom(store, id);
    const { projectId, familiarIds } = room.metadata;
    const authority = await groupAuthority();
    requireAccess(authority, projectId, familiarIds);
    if (room.revision !== expectedRevision || room.exchanges.some(entry => entry.user.id === user.id)) {
      throw new GroupChatStoreError(409, "Reload this room and try again.");
    }
    if (recipients.some(recipient => !familiarIds.includes(recipient.familiarId))) {
      throw new GroupChatStoreError(400, "Choose recipients in this room.");
    }
    const sessions = groupSessions(room, authority);
    const createdAt = new Date().toISOString();
    const replies: Dispatch[] = recipients.map(recipient => ({
      ...recipient, createdAt, runId: randomUUID(),
      sessionId: sessions[recipient.familiarId] ?? randomUUID(),
    }));
    room.exchanges.push({ user, projectId, familiarIds, replies });
    return { replies, revision: ++room.revision };
  });
}

export async function claimGroupReply(id: string, runId: string, familiarId: string) {
  return mutateStore(async store => {
    const room = requireRoom(store, id);
    const authority = await groupAuthority();
    requireAccess(authority, room.metadata.projectId, room.metadata.familiarIds);
    const exchange = room.exchanges.find(item => item.replies.some(reply => reply.runId === runId));
    const reply = exchange?.replies.find(item => item.runId === runId);
    if (!exchange || !reply || reply.familiarId !== familiarId || exchange.projectId !== room.metadata.projectId) {
      throw new GroupChatStoreError(404, "Group Chat reply is unavailable.");
    }
    const access = requireAccess(authority, exchange.projectId, exchange.familiarIds);
    if (reply.claimedAt) throw new GroupChatStoreError(409, "This reply was already started. Reload the room to see its outcome.");
    reply.claimedAt = new Date().toISOString();
    return { ...access, sessionId: reply.sessionId };
  });
}

export async function recordGroupReplyRejection(id: string, runId: string, reason: string) {
  return mutateStore(async store => {
    const room = requireRoom(store, id);
    const reply = room.exchanges.flatMap(exchange => exchange.replies)
      .find(item => item.runId === runId && item.claimedAt);
    if (reply) reply.rejection = reason;
  });
}

function dispatchActive(dispatch: Dispatch): boolean {
  if (dispatch.rejection) return false;
  const buffer = getRunBufferStatus(dispatch.runId);
  return buffer ? !buffer.done : Date.now() - Date.parse(dispatch.claimedAt ?? dispatch.createdAt) < ADMISSION_GRACE_MS;
}

export async function reserveGroupRetry(id: string, expectedRevision: number, replyId: string, previousRunId: string) {
  return mutateStore(async store => {
    const room = requireRoom(store, id);
    const authority = await groupAuthority();
    requireAccess(authority, room.metadata.projectId, room.metadata.familiarIds);
    if (room.revision !== expectedRevision) throw new GroupChatStoreError(409, "Reload this room and try again.");
    const exchange = room.exchanges.find(item => item.replies.some(reply => reply.replyId === replyId));
    const reply = exchange?.replies.find(item => item.replyId === replyId);
    if (!exchange || !reply || reply.runId !== previousRunId || exchange.projectId !== room.metadata.projectId ||
        !room.metadata.familiarIds.includes(reply.familiarId)) {
      throw new GroupChatStoreError(404, "Group Chat reply is unavailable.");
    }
    requireAccess(authority, exchange.projectId, exchange.familiarIds);
    if (dispatchActive(reply)) throw new GroupChatStoreError(409, "This reply is still running.");
    const conversation = reply.claimedAt ? await loadConversationCached(reply.sessionId) : null;
    if (reconcileGroupReply(formatReply(exchange, reply), conversation, false).reply.status === "done") {
      throw new GroupChatStoreError(409, "This reply already finished.");
    }
    reply.runId = randomUUID();
    reply.createdAt = new Date().toISOString();
    delete reply.claimedAt;
    delete reply.rejection;
    return { reply, revision: ++room.revision };
  });
}

function formatReply(exchange: Exchange, dispatch: Dispatch): GroupReply {
  return {
    id: dispatch.replyId,
    role: "assistant",
    familiarId: dispatch.familiarId,
    replyTo: exchange.user.id,
    runId: dispatch.runId,
    sessionId: dispatch.claimedAt ? dispatch.sessionId : null,
    text: "",
    status: dispatch.rejection ? "error" : dispatch.claimedAt ? "streaming" : "queued",
    error: dispatch.rejection,
    createdAt: dispatch.createdAt,
  };
}

export async function readGroupRooms(id?: string) {
  const [store, authority] = await Promise.all([readStore(), groupAuthority()]);
  const visible = store.rooms.filter(room => !room.deleted &&
    authorize(authority, room.metadata.projectId, room.metadata.familiarIds));
  if (!id) {
    return { rooms: visible.map(room => ({ group: { ...room.metadata, sessions: groupSessions(room, authority) }, revision: room.revision })) };
  }
  const room = visible.find(item => item.metadata.id === id);
  if (!room) throw new GroupChatStoreError(404, "Group Chat room is unavailable.");
  const exchanges = room.exchanges.filter(exchange => authorize(authority, exchange.projectId, exchange.familiarIds))
    .slice(-TRANSCRIPT_CAP);
  const conversations = new Map<string, ReturnType<typeof loadConversationCached>>();
  const transcript = await Promise.all(exchanges.map(async exchange => {
    const replies = await Promise.all(exchange.replies.map(async dispatch => {
      const reply = formatReply(exchange, dispatch);
      if (!dispatch.claimedAt) {
        if (Date.now() - Date.parse(dispatch.createdAt) < ADMISSION_GRACE_MS) return { reply };
        return { reply: { ...reply, status: "error", outcome: "skipped" } satisfies GroupReply };
      }
      if (!conversations.has(dispatch.sessionId)) conversations.set(dispatch.sessionId, loadConversationCached(dispatch.sessionId));
      return reconcileGroupReply(reply, await conversations.get(dispatch.sessionId) ?? null, dispatchActive(dispatch));
    }));
    return [exchange.user, ...replies.map((item: GroupReplyRecovery) => item.reply)];
  }));
  return { group: { ...room.metadata, sessions: groupSessions(room, authority) }, revision: room.revision, transcript: transcript.flat() };
}
