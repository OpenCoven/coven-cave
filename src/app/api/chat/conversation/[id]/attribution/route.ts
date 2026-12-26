import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { isSafeConversationSessionId, loadConversation, saveConversation, withConversationLock } from "@/lib/cave-conversations";
import { loadConfig, loadState } from "@/lib/cave-config";
import { callDaemonTarget, daemonTargetForConfig, type DaemonRequest } from "@/lib/coven-daemon";
import { isMobileAccessRequest, readJsonBody, rejectNonLocalRequest, rejectNonLocalOrMobileRequest } from "@/lib/server/api-security";
import { checkReply, continueReply, sourceForLaunch, type ReplyCheck } from "@/lib/server/reply-attribution";
import { projectLegacyAssistantText } from "@/lib/server/legacy-reasoning-projection";

import { continuationReview } from "@/lib/server/continuation-review";

const reviews = continuationReview();

export const dynamic = "force-dynamic";

function present(result: ReplyCheck = { label: "unverified" }, text?: string, pending?: { id: string; prompt: string }, canPropose = false) {
  const textDigest = text && "speaker" in result ? createHash("sha256").update(text).digest("hex") : undefined;
  return NextResponse.json({ ...result, textDigest, pending, canPropose }, { headers: { "Cache-Control": "private, no-store" } });
}

type Context = { params: Promise<{ id: string }> };
type TurnRequest = { citation: string; prompt?: string; decision?: "approve" | "decline"; requestId?: string };

export async function GET(req: Request, context: Context) {
  const denied = rejectNonLocalOrMobileRequest(req);
  if (denied) return denied;
  if (!new URL(req.url).searchParams.has("turnId")) {
    return rejectNonLocalRequest(req) ?? retention(context);
  }
  return inspect(req, context);
}

// Only the local desktop can change retention. The ordinary chat writer
// and a paired device cannot supply consent. A fork needs its own opt-in.
export async function PUT(req: Request, context: Context) {
  const denied = rejectNonLocalRequest(req);
  if (denied) return denied;
  const parsed = await readJsonBody<{ enabled: boolean }>(req, 1024);
  if (!parsed.ok) return parsed.response;
  if (typeof parsed.body?.enabled !== "boolean") return NextResponse.json({}, { status: 400 });
  return retention(context, parsed.body.enabled);
}

async function retention({ params }: Context, enabled?: boolean) {
  const { id } = await params;
  const missing = () => NextResponse.json({}, { status: 404 });
  if (!isSafeConversationSessionId(id)) return missing();
  return withConversationLock(id, async () => {
    const owner = (await loadState()).sessionFamiliar[id];
    const chat = owner && await loadConversation(id);
    if (!chat || chat.sessionId !== id || chat.familiarId !== owner) return missing();
    if (enabled !== undefined) {
      if (enabled) chat.replyRetention = { sessionId: id, familiarId: owner };
      else delete chat.replyRetention;
      await saveConversation(chat);
    }
    return NextResponse.json({
      enabled: chat.replyRetention?.sessionId === id && chat.replyRetention.familiarId === owner,
    }, { headers: { "Cache-Control": "private, no-store" } });
  });
}

// A proposal uses a separate HTTP method. A server that only supports
// desktop sends must refuse this request even over simulator loopback.
export async function PATCH(req: Request, context: Context) {
  const denied = rejectNonLocalOrMobileRequest(req);
  if (denied) return denied;
  const parsed = await readJsonBody<TurnRequest>(req, 24 * 1024);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  if (typeof body?.citation !== "string" || !/^[a-f0-9]{64}$/.test(body.citation) ||
      typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 4096 ||
      body.requestId !== undefined || body.decision !== undefined) {
    return NextResponse.json({ delivery: "unavailable" }, { status: 400 });
  }
  return inspect(req, context, body, true);
}

export async function POST(req: Request, context: Context) {
  const denied = rejectNonLocalRequest(req);
  if (denied) return denied;
  const parsed = await readJsonBody<TurnRequest>(req, 70 * 1024);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  const decision = (body?.decision === "approve" || body?.decision === "decline") &&
    typeof body.requestId === "string" && body.prompt === undefined;
  const compose = typeof body?.prompt === "string" && body.prompt.trim() && body.prompt.length <= 65536 &&
    body.requestId === undefined && body.decision === undefined;
  if (typeof body?.citation !== "string" || "intent" in body || !/^[a-f0-9]{64}$/.test(body.citation) ||
      (!decision && !compose)) {
    return NextResponse.json({ delivery: "unavailable" }, { status: 400 });
  }
  return inspect(req, context, body);
}

async function inspect(req: Request, { params }: Context, send?: TurnRequest, propose = false) {
  const unavailable = () => send ? NextResponse.json({ delivery: "unavailable" }, { status: 409 }) : present();
  const { id } = await params;
  const turnId = new URL(req.url).searchParams.get("turnId");
  if (!isSafeConversationSessionId(id) || !turnId || turnId.length > 256) return unavailable();
  const owner = (await loadState()).sessionFamiliar[id];
  if (!owner) return unavailable();
  const chat = await loadConversation(id);
  if (!chat || chat.sessionId !== id || chat.familiarId !== owner) return unavailable();
  const turns = chat.turns.filter(turn => turn.id === turnId);
  const turn = turns[0];
  if (turns.length !== 1 || turn.role !== "assistant" || turn.isError || turn.cancelled ||
      !turn.replyLaunchId || projectLegacyAssistantText(turn.text, false) !== turn.text) return unavailable();
  try {
    const target = daemonTargetForConfig(await loadConfig());
    if (target.mode !== "local") return unavailable();
    const call = (request: DaemonRequest) => callDaemonTarget(target, {
      hardTimeoutMs: 4000, ...request, retryTransportFailure: false, signal: req.signal,
    });
    const source = await sourceForLaunch(call, turn.replyLaunchId);
    if (!source) return unavailable();
    const mobile = isMobileAccessRequest(req);
    const key = (citation: string) => JSON.stringify([id, turnId, citation]);
    if (send && !propose) {
      const prompt = send.decision ? reviews.take(key(send.citation), send.requestId!) : send.prompt;
      if (!prompt) return unavailable();
      if (send.decision === "decline") return NextResponse.json({ delivery: "declined" });
      const delivery = await continueReply(call, source, turn.text, owner, send.citation, prompt);
      return NextResponse.json({ delivery }, { status: delivery === "delivered" ? 200 : delivery === "unknown" ? 502 : 409 });
    }
    const view = await checkReply(call, source, turn.text, owner);
    if (!("citation" in view) || !view.canContinue) return send ? unavailable() : present(view, turn.text);
    if (send) {
      if (send.citation !== view.citation || !send.prompt || !reviews.propose(key(view.citation), send.prompt)) return unavailable();
      return NextResponse.json({ delivery: "awaiting_desktop" }, { status: 202 });
    }
    if (mobile) return present({ ...view, canContinue: false }, turn.text, undefined, true);
    return present(view, turn.text, reviews.read(key(view.citation)));
  } catch {
    return unavailable();
  }
}
