import type { CovenGroup, GroupReply, GroupTurn, GroupUserTurn } from "./group-chat.ts";

export type SharedGroup = {
  group: CovenGroup;
  revision: number;
};

export type SharedGroupTranscript = SharedGroup & { transcript: GroupTurn[] };

export class SharedGroupError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "SharedGroupError";
  }
}

async function requestSharedGroup<T>(params: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/chat/groups${params}`, { cache: "no-store", ...init });
  const result = await response.json();
  if (!response.ok || result.ok !== true) {
    throw new SharedGroupError(response.status, result.error ?? "Group Chat is unavailable.");
  }
  return result as T;
}

function mutateSharedGroup<T>(body: object): Promise<T> {
  return requestSharedGroup("", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function listSharedGroups(signal: AbortSignal): Promise<SharedGroup[]> {
  return (await requestSharedGroup<{ rooms: SharedGroup[] }>("", { signal })).rooms;
}

export function loadSharedGroup(id: string, signal: AbortSignal): Promise<SharedGroupTranscript> {
  return requestSharedGroup(`?id=${encodeURIComponent(id)}`, { signal });
}

export function saveSharedGroup(group: CovenGroup, revision: number | null): Promise<{ revision: number }> {
  return mutateSharedGroup({ action: "save-room", group, revision });
}

export function deleteSharedGroup(id: string, revision: number): Promise<void> {
  return mutateSharedGroup({ action: "delete-room", id, revision });
}

type ReservedReply = { replyId: string; familiarId: string; runId: string; sessionId: string };

export function reserveSharedGroupTurn(
  id: string,
  revision: number,
  user: GroupUserTurn,
  replies: readonly GroupReply[],
): Promise<{ revision: number; replies: ReservedReply[] }> {
  return mutateSharedGroup({
    action: "reserve-turn", id, revision, user,
    recipients: replies.map(reply => ({ replyId: reply.id, familiarId: reply.familiarId })),
  });
}

export function reserveSharedGroupRetry(
  id: string,
  revision: number,
  replyId: string,
  runId: string,
): Promise<{ revision: number; reply: ReservedReply }> {
  return mutateSharedGroup({ action: "reserve-retry", id, revision, replyId, runId });
}

const SHARED_IDS_KEY = "cave:group-chat:shared-ids:v1";

export function loadSharedGroupIds(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SHARED_IDS_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function rememberSharedGroups(ids: Iterable<string>) {
  try {
    localStorage.setItem(SHARED_IDS_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // The current client still tracks the ids in memory.
  }
}
