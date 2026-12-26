import { requestAgentsNewChat, resolveSourceChatProjectRoot, SourceChatProjectMissingError, type AgentsNewChatRequest } from "./agents-new-chat";
import { startBackgroundChat } from "./background-chat";
import { signalSweepIdentity } from "./signal-sweep-identity";
import type { ThreadSignalReviewItem } from "./thread-self-report";

/** `sessionId` names a fix running in its own chat. Without one, the request
 * went to Chat, which opens it. `sent: false` proves that nothing ran. */
type FixDispatch = { ok: true; sessionId?: string } | { ok: false; error: string; sent: boolean };
export type SignalSweepLaunch = (FixDispatch | { ok: false; error: string }) & { requestId?: string; accepted?: string[] };

/** Fixes run in a new chat behind the current page (#7061). That needs the
 * source thread's project. When the thread is gone, or the report never named
 * one, Chat opens and uses the current project instead. */
async function dispatchFix(request: AgentsNewChatRequest & { familiarId: string; initialPrompt: string }, canDispatch: () => boolean): Promise<FixDispatch> {
  const changed: FixDispatch = { ok: false, sent: false, error: "The signal selection changed. No fix thread was requested." };
  let projectRoot: string | null = request.projectRoot ?? null;
  if (!projectRoot && request.sourceSessionId) {
    try { projectRoot = await resolveSourceChatProjectRoot(request); }
    catch (error) {
      if (!(error instanceof SourceChatProjectMissingError)) {
        return { ok: false, sent: false, error: "Couldn’t load the source thread’s project. Try again." };
      }
    }
  }
  if (!canDispatch()) return changed;
  if (!projectRoot) {
    const { sourceSessionId: _missing, ...rest } = request;
    const opened = requestAgentsNewChat(rest);
    return opened.ok ? { ok: true } : { ...opened, sent: false };
  }
  return startBackgroundChat({ familiarId: request.familiarId, projectRoot, prompt: request.initialPrompt, permissionMode: "full", origin: request.origin });
}

export type SignalSweepAccess = { available: boolean; error?: string };
const observedReceipts = new Map<string, string>();
const receiptKey = (familiarId: string, identity: string) => JSON.stringify([familiarId, identity]);
export async function checkSignalSweepAccess(familiarId: string): Promise<SignalSweepAccess> {
  try {
    const response = await fetch(`/api/chat/signal-sweeps?${new URLSearchParams({ familiarId })}`, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
    const body = await response.json();
    if (!response.ok || body.ok !== true || typeof body.available !== "boolean") throw new Error();
    return { available: body.available, error: typeof body.error === "string" ? body.error : undefined };
  } catch { return { available: false, error: "Couldn’t check signal fix access. Check again before starting a thread." }; }
}

/** One server reservation covers both the card and analytics entry points.
 * New reports keep the same upstream identity, so neither a remount nor a
 * regenerated report makes an unresolved blocker new work. */
export async function launchSignalSweep(
  familiarId: string,
  items: readonly ThreadSignalReviewItem[],
  request: Omit<AgentsNewChatRequest, "familiarId" | "requestId" | "initialPrompt">,
  prompt: (accepted: readonly ThreadSignalReviewItem[]) => string,
  retry = false,
  canDispatch: () => boolean = () => true,
  scope = request.sourceSessionId ?? "",
  sourceReportId = "",
): Promise<SignalSweepLaunch> {
  const keyOf = (item: ThreadSignalReviewItem) => signalSweepIdentity(item, scope);
  try {
    const response = await fetch("/api/chat/signal-sweeps", { method: "POST", signal: AbortSignal.timeout(8_000), headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "prepare", familiarId, sourceReportId, identities: items.map(keyOf),
        ...(retry ? { expectedPrevious: Object.fromEntries(items.flatMap((item) => {
          const identity = keyOf(item), receipt = observedReceipts.get(receiptKey(familiarId, identity));
          return receipt ? [[identity, receipt]] : [];
        })) } : {}) }) });
    const body = await response.json();
    if (body.receipts && typeof body.receipts === "object") {
      for (const identity of items.map(keyOf)) {
        if (typeof body.receipts[identity] === "string") observedReceipts.set(receiptKey(familiarId, identity), body.receipts[identity]);
      }
      while (observedReceipts.size > 2_000) observedReceipts.delete(observedReceipts.keys().next().value!);
    }
    if (!response.ok || body.ok !== true || typeof body.requestId !== "string" || !Array.isArray(body.accepted)) {
      return { ok: false, error: typeof body.error === "string" ? body.error : "Couldn’t establish a signal fix receipt. Check again." };
    }
    const accepted = items.filter((item) => body.accepted.includes(keyOf(item)));
    if (!accepted.length) return { ok: false, error: "No new signals need a fix thread." };
    const result = await dispatchFix({ ...request, familiarId, requestId: body.requestId,
      initialPrompt: prompt(accepted), initialControls: { ...request.initialControls, permissionMode: "full" } }, canDispatch);
    if (!result.ok && !result.sent) {
      // Nothing ran, so the same signal can be requested again. Uncertain
      // sends and later failures keep their receipt to avoid duplicate work.
      await fetch("/api/chat/signal-sweeps", { method: "POST", signal: AbortSignal.timeout(8_000), headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "release", familiarId, requestId: body.requestId }) }).catch(() => {});
    } else {
      await fetch("/api/chat/signal-sweeps", { method: "POST", signal: AbortSignal.timeout(8_000), headers: { "content-type": "application/json" },
        keepalive: true, body: JSON.stringify({ action: "commit", familiarId, requestId: body.requestId }) }).catch(() => {});
    }
    return { ...result, requestId: body.requestId, accepted: body.accepted };
  } catch { return { ok: false, error: "Couldn’t confirm the signal fix request. Review Chat before checking again." }; }
}
