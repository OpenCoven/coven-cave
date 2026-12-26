import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { DaemonRequest, DaemonResponse } from "../coven-daemon.ts";
import { projectDisplayText } from "./chat-display-projection.ts";

export const PROFILE = "coven.reply_attribution.v1";
type Call = (request: DaemonRequest) => Promise<DaemonResponse>;
type RecordValue = Record<string, unknown>;
const object = (x: unknown): RecordValue =>
  x !== null && typeof x === "object" && !Array.isArray(x) ? x as RecordValue : {};
const digest = (x: unknown) => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
const uuid = (x: unknown): x is string =>
  typeof x === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);

export type ReplySource = { sessionId: string; eventId: string; receiptId?: string; representedRole?: string };
export type ReplyCheck = {
  label: "direct_quotation" | "represented_role" | "attributed_summary" | "isolated_session_output";
  speaker: string;
  role?: string;
  citation: string;
  canContinue: boolean;
  runCompleted: boolean;
} | { label: "unverified" | "unverified_historical_text" };
const unknown: ReplyCheck = { label: "unverified" };

function displayName(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 128 || /[\r\n]/.test(value)) return;
  if (projectDisplayText(value, { classification: "tool-name", complete: true }) === value) return value;
}

// A PTY chunk may contain an echoed prompt, an init record, and several
// messages. Only one complete, explicitly authored text record is citable.
function assistantText(payload: RecordValue): string | undefined {
  if (typeof payload.data !== "string") return;
  const texts: string[] = [];
  for (const line of payload.data.split("\n")) {
    if (!line.trim()) continue;
    let entry: RecordValue;
    try { entry = object(JSON.parse(line)); } catch { return; }
    if (entry.type === "system" && entry.subtype === "init") continue;
    const message = object(entry.message);
    if (entry.type !== "assistant" || (message.role !== undefined && message.role !== "assistant")) return;
    if (!Array.isArray(message.content) || message.content.length !== 1) return;
    const block = object(message.content[0]);
    if (block.type !== "text" || typeof block.text !== "string") return;
    texts.push(block.text);
  }
  return texts.length === 1 ? texts[0] : undefined;
}

type Resolution = { view: ReplyCheck; reference?: RecordValue };

async function resolve(call: Call, source: ReplySource, text: string, familiar: string): Promise<Resolution> {
  if (!uuid(source.sessionId) || !uuid(source.eventId) || !text) return { view: unknown };
  const health = await call({ path: "/api/v1/health" });
  const contracts = object(object(health.data).capabilities).replyAttributionContracts;
  if (!health.ok || !Array.isArray(contracts) || !contracts.includes(PROFILE)) return { view: unknown };
  const mint = await call({ path: "/api/v1/attribution/replies/" + source.eventId });
  const minted = object(mint.data);
  if (!mint.ok || minted.contract !== PROFILE || minted.sessionId !== source.sessionId ||
      object(minted.reply).eventId !== source.eventId) return { view: unknown };
  if (minted.state === "legacy") return { view: { label: "unverified_historical_text" } };
  const ref = object(minted.reference);
  const author = object(ref.author);
  if (minted.state !== "verified" || ref.profile !== PROFILE ||
      ref.replyEventId !== source.eventId || ref.sessionId !== source.sessionId ||
      !digest(ref.contentDigest) || !digest(author.bindingDigest) || !displayName(author.harness) ||
      author.familiarId !== familiar || !displayName(author.familiarId)) return { view: unknown };
  const request = object(ref.request);
  if (request.kind !== "launch" && !(request.kind === "input" && uuid(request.eventId) && digest(request.digest))) return { view: unknown };
  const reference = source.representedRole ? { ...ref, representedRole: source.representedRole } : ref;
  const action = uuid(source.receiptId) ? { receiptEventId: source.receiptId } : undefined;
  const resolved = await call({ method: "POST", path: "/api/v1/attribution/resolve", body: { reference, action } });
  const r = object(resolved.data);
  if (!resolved.ok || r.contract !== PROFILE || r.state !== "verified" ||
      r.sessionId !== source.sessionId || r.conversationId !== ref.conversationId ||
      !isDeepStrictEqual(r.author, author) || !isDeepStrictEqual(r.request, request) ||
      !isDeepStrictEqual(r.reply, minted.reply)) return { view: unknown };
  const reply = object(r.reply);
  const payload = object(reply.payload);
  const label = r.label;
  if (label === "attributed_summary") {
    if (reply.kind !== "cast.summary" || payload.text !== text) return { view: unknown };
  } else {
    if (label !== "direct_quotation" && label !== "represented_role" && label !== "isolated_session_output") return { view: unknown };
    if (reply.kind !== "output" || assistantText(payload) !== text) return { view: unknown };
  }
  const role = label === "represented_role" ? displayName(r.representedRole) : undefined;
  if (label === "represented_role" && (!role || role !== source.representedRole)) return { view: unknown };
  const claim = object(r.action);
  const receipt = object(claim.receipt);
  const runCompleted = !!action && claim.state === "verified" && receipt.kind === "exit" &&
    receipt.eventId === action.receiptEventId && digest(receipt.digest) &&
    isDeepStrictEqual(claim.executor, author) && object(claim.observedResult).status === "completed";
  const citation = createHash("sha256").update(JSON.stringify([reference, text])).digest("hex");
  return { reference, view: {
    citation, label, speaker: author.familiarId as string, role, runCompleted,
    canContinue: (label === "direct_quotation" || label === "represented_role") &&
      typeof r.conversationId === "string" && !!r.conversationId && object(r.continuation).eligible === true,
  } };
}

export async function checkReply(call: Call, source: ReplySource, text: string, familiar: string): Promise<ReplyCheck> {
  return (await resolve(call, source, text, familiar)).view;
}

export type Delivery = "delivered" | "unavailable" | "unknown";

export async function continueReply(call: Call, source: ReplySource, text: string, familiar: string,
  citation: string, prompt: string): Promise<Delivery> {
  const { view, reference } = await resolve(call, source, text, familiar);
  if (!reference || !("citation" in view) || !view.canContinue || view.citation !== citation || !prompt.trim()) {
    return "unavailable";
  }
  // After a transport failure the daemon may already have accepted the turn.
  // Never retry or switch to a fresh conversation.
  try {
    const response = await call({ method: "POST", path: "/api/v1/attribution/continue",
      body: { reference, prompt }, retryTransportFailure: false, hardTimeoutMs: 120_000 });
    const result = object(response.data);
    const code = object(result.error).code;
    if ((response.status === 409 && code === "continuation_unavailable") ||
        (response.status === 404 && code === "attribution_not_found")) return "unavailable";
    if (response.ok && [201, 202].includes(response.status) && result.ok === true && result.contract === PROFILE &&
        result.conversationId === reference.conversationId && isDeepStrictEqual(result.author, reference.author)) {
      return "delivered";
    }
  } catch { return "unknown"; }
  return "unknown";
}

// The launch belongs to one server-recorded turn. Never search the rest
// of the transcript for a text match or use the latest harness session.
export async function sourceForLaunch(call: Call, sessionId: string): Promise<ReplySource | undefined> {
  if (!uuid(sessionId)) return;
  const page = await call({ path: "/api/v1/events?sessionId=" + sessionId + "&limit=200" });
  const rows = object(page.data).events;
  if (!page.ok || object(page.data).hasMore !== false || !Array.isArray(rows) || rows.length >= 200) return;
  const events = rows.map(object);
  if (events.some(row => row.session_id !== sessionId || row.kind === "input" || row.kind === "output_truncated")) return;
  const outputs = events.filter(row => row.kind === "output" || row.kind === "cast.summary");
  const exits = events.filter(row => row.kind === "exit");
  if (outputs.length !== 1 || !uuid(outputs[0].id)) return;
  return { sessionId, eventId: outputs[0].id,
    receiptId: exits.length === 1 && uuid(exits[0].id) ? exits[0].id : undefined };
}
