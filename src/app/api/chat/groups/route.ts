import { COVEN_RESPONSE_MODES, type GroupUserTurn } from "@/lib/group-chat";
import {
  deleteGroupRoom,
  GroupChatStoreError,
  readGroupRooms,
  reserveGroupRetry,
  reserveGroupTurn,
  saveGroupRoom,
  type RoomMetadata,
} from "@/lib/server/group-chat-store";
import { isLocalOrigin } from "@/lib/server/local-origin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const options = { headers: { "cache-control": "no-store" } };
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
const isText = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.length <= limit;
const isTime = (value: unknown): value is string =>
  isText(value, 40) && Number.isFinite(Date.parse(value));
const isRevision = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
const isIds = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= 32 && value.every(isId) && new Set(value).size === value.length;
const isMode = (value: unknown): value is RoomMetadata["responseMode"] =>
  COVEN_RESPONSE_MODES.some(mode => mode === value);

function roomMetadata(value: unknown): RoomMetadata | null {
  if (!isRecord(value) || !isId(value.id) || !isId(value.projectId) ||
      !isText(value.name, 200) || !isIds(value.familiarIds) || !value.familiarIds.length ||
      !isMode(value.responseMode) || !isTime(value.createdAt) || !isTime(value.updatedAt)) return null;
  const { id, projectId, name, familiarIds, responseMode, createdAt, updatedAt } = value;
  const metadata: RoomMetadata = { id, projectId, name, familiarIds, responseMode, createdAt, updatedAt };
  if (isId(value.firstResponderId) || value.firstResponderId === null) metadata.firstResponderId = value.firstResponderId;
  if (isIds(value.excludedFamiliarIds)) metadata.excludedFamiliarIds = value.excludedFamiliarIds;
  for (const key of ["subject", "summary", "topic", "goal"] as const) {
    const entry = value[key];
    if (isText(entry, 16_384)) metadata[key] = entry;
  }
  return metadata;
}

function userTurn(value: unknown): GroupUserTurn | null {
  if (!isRecord(value) || !isId(value.id) || !isTime(value.createdAt) ||
      !isText(value.text, 65_536) || !value.text.trim()) return null;
  const user: GroupUserTurn = { id: value.id, role: "user", text: value.text, createdAt: value.createdAt };
  if (isIds(value.targetFamiliarIds)) user.targetFamiliarIds = value.targetFamiliarIds;
  if (isMode(value.responseMode)) user.responseMode = value.responseMode;
  if (isId(value.delegatedByFamiliarId) && isId(value.delegationSourceReplyId) &&
      typeof value.delegationDepth === "number" && Number.isSafeInteger(value.delegationDepth)) {
    user.delegatedByFamiliarId = value.delegatedByFamiliarId;
    user.delegationSourceReplyId = value.delegationSourceReplyId;
    user.delegationDepth = value.delegationDepth;
  }
  return user;
}

function error(status: number, message: string) {
  return Response.json({ ok: false, error: message }, { ...options, status });
}

function forbidden() {
  return Response.json({
    ok: false, error: "Shared Group Chat is available from this desktop.",
  }, { ...options, status: 403 });
}

function toResponse(reason: unknown) {
  if (reason instanceof GroupChatStoreError) return error(reason.status, reason.message);
  console.warn("[group-chat] room store unavailable", reason);
  return error(503, "Group Chat is temporarily unavailable. Reload the room to try again.");
}

export async function GET(req: Request) {
  if (!isLocalOrigin(req)) return forbidden();
  const id = new URL(req.url).searchParams.get("id");
  if (id !== null && !isId(id)) return error(400, "Invalid Group Chat room.");
  try {
    return Response.json({ ok: true, ...await readGroupRooms(id ?? undefined) }, options);
  } catch (reason) {
    return toResponse(reason);
  }
}

export async function POST(req: Request) {
  if (!isLocalOrigin(req)) return forbidden();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return error(400, "Request contains invalid JSON.");
  }
  if (!isRecord(body)) return error(400, "Invalid Group Chat request.");
  try {
    if (body.action === "save-room") {
      const metadata = roomMetadata(body.group);
      if (!metadata || (body.revision !== null && !isRevision(body.revision))) {
        return error(400, "Invalid Group Chat room.");
      }
      return Response.json({ ok: true, revision: await saveGroupRoom(metadata, body.revision) }, options);
    }
    if (!isId(body.id) || !isRevision(body.revision)) return error(400, "Invalid Group Chat room.");
    if (body.action === "delete-room") {
      await deleteGroupRoom(body.id, body.revision);
      return Response.json({ ok: true }, options);
    }
    if (body.action === "reserve-retry") {
      if (!isId(body.replyId) || !isId(body.runId)) return error(400, "Invalid Group Chat reply.");
      return Response.json({
        ok: true,
        ...await reserveGroupRetry(body.id, body.revision, body.replyId, body.runId),
      }, options);
    }
    if (body.action === "reserve-turn") {
      const user = userTurn(body.user);
      const recipients = body.recipients;
      if (!user || !Array.isArray(recipients) || !recipients.length || recipients.length > 32 ||
          !recipients.every(entry => isRecord(entry) && isId(entry.replyId) && isId(entry.familiarId))) {
        return error(400, "Invalid Group Chat turn.");
      }
      const selected = recipients.map(({ replyId, familiarId }) => ({ replyId, familiarId }));
      if (new Set(selected.map(entry => entry.replyId)).size !== selected.length ||
          new Set(selected.map(entry => entry.familiarId)).size !== selected.length) {
        return error(400, "Duplicate Group Chat recipients.");
      }
      return Response.json({
        ok: true,
        ...await reserveGroupTurn(body.id, body.revision, user, selected),
      }, options);
    }
    return error(400, "Unknown Group Chat action.");
  } catch (reason) {
    return toResponse(reason);
  }
}
