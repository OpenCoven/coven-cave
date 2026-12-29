import { projectProgressDetails } from "@/lib/server/chat-display-projection";


import { NextResponse } from "next/server";

import {
  bindingFor,
  enqueueOfflineTravelItem,
  type CaveConfig,
  loadConfig,
  loadState,
  sessionTitleRevision,
  setSessionTitleAutoIfOwned,
} from "@/lib/cave-config";
import { chatSummaryTitle, chatTitleFromPrompt, defaultChatTitleForSession, legacyChatSummaryTitle } from "@/lib/cave-chat-titles";
import {
  hasMaterialTitleChange,
  isRenameDueAtTurn,
  normalizeChatAutoRenamePolicy,
  renameTitleFromRecentExchanges,
} from "@/lib/chat-auto-rename";
import { resolveActivePath } from "@/lib/conversation-tree";
import { type ChatAttachment } from "@/lib/chat-attachments";
import type { SessionOrigin } from "@/lib/types";
import { normalizeChatAttentionOperationId } from "@/lib/chat-attention";

import { type CovenLaunchCommand } from "@/lib/coven-bin";

import {
  evaluateRuntimeAvailability,
  type DirectRunnerId,
  type RuntimeAvailability,
  type RuntimeRunnerId,
} from "@/lib/runtime-availability";

import {
  setChatRunStopHandler,
  registerChatRun,
  unregisterChatRun,
  addChatRunKeys,
  type ChatRunHandle,
} from "@/lib/server/chat-stop-registry";

import { type LocalRuntimeCapabilityPlan } from "@/lib/server/local-runtime-capability-gate";

import type { OpenClawDeviceCredentialStore } from "@/lib/server/openclaw-device-credentials";

import type { OpenClawRegistryCheckpoint, OpenClawRegistryKeyring } from "@/lib/openclaw-compatibility";
import { canonicalHarnessId } from "@/lib/harness-adapters";
import { runtimeHandoffEpoch } from "@/lib/chat-runtime-handoff";
import {
  type ChatTurn,
  type ConversationFile,
  loadConversation,
  persistQueuedOfflineConversation,
} from "@/lib/cave-conversations";

import type { ChatResponseMetadata } from "@/lib/chat-response-metadata";
import { extractChatAttentionMarker, extractIncompleteChatAttentionMarker } from "@/lib/chat-attention-marker";
import { splitReasoning } from "@/lib/chat-reasoning";
import { protectApproveMarkers } from "@/lib/approve-blocks";
import { projectLegacyAssistantText } from "@/lib/server/legacy-reasoning-projection";
import type { StreamEvent } from "@/lib/stream-events";
import { deriveTravelClientStatus } from "@/lib/travel-client-state";

import { offlineQueuedModelIntent, persistedTurnControls } from "./chat-send-models";

import { type ModelControlValues } from "@/lib/model-control-capabilities";

import { chatSse } from "./chat-send-sse";

// A transport drop no longer kills the harness (deliberate Stop goes through
// /api/chat/stop), but a detached run must not outlive its usefulness forever
// — SIGTERM the child if it is still running this long after the client
// vanished. Long enough for any real reply to finish, short enough to bound
// runaway children nobody is listening to.
export const CHAT_DETACH_MAX_MS = Math.max(
  60_000,
  Number(process.env.COVEN_CAVE_CHAT_DETACH_MAX_MS ?? 10 * 60_000) || 10 * 60_000,
);

export type LocalRuntimePlan = LocalRuntimeCapabilityPlan & {
  command: string;
  fixedArgs: string[];
  requiredFiles?: string[];
  env: NodeJS.ProcessEnv;
  cwd?: string;
  unresolvedWindowsShim?: boolean;
};

export function createLocalRuntimePlan(input: {
  runner: DirectRunnerId;
  launch: Pick<CovenLaunchCommand, "command" | "fixedArgs" | "unresolvedWindowsShim"> & {
    requiredFiles?: string[];
  };
  env: NodeJS.ProcessEnv;
  availability?: RuntimeAvailability;
  /** Names the runner a supplied Coven-backed availability was tagged for, so
   * the capability gate can tell a wrapper launch from a drifted plan. */
  availabilityRunner?: RuntimeRunnerId;
  cwd?: string;
}): LocalRuntimePlan {
  const availability = input.availability ?? evaluateRuntimeAvailability({
    runner: input.runner,
    command: input.launch.command,
    env: input.env,
    requiredFiles: input.launch.requiredFiles,
    unresolvedWindowsShim: input.launch.unresolvedWindowsShim === true,
    cwd: input.cwd,
  });
  return {
    runner: input.runner,
    command: input.launch.command,
    fixedArgs: input.launch.fixedArgs,
    ...(input.launch.requiredFiles ? { requiredFiles: input.launch.requiredFiles } : {}),
    env: input.env,
    ...(input.cwd ? { cwd: input.cwd } : {}),
    availability,
    ...(input.availabilityRunner ? { availabilityRunner: input.availabilityRunner } : {}),
    ...(input.launch.unresolvedWindowsShim
      ? { unresolvedWindowsShim: true as const }
      : {}),
  };
}

export function hermesLaunchFailure(plan?: LocalRuntimePlan): { code: string; message: string } {
  const availability = plan && evaluateRuntimeAvailability({
    runner: "hermes",
    command: plan.command,
    env: plan.env,
    cwd: plan.cwd,
  });
  if (availability && availability.state !== "ready") {
    return { code: availability.code, message: availability.message };
  }
  return {
    code: "runtime_unlaunchable",
    message: "Hermes failed to start. Check its installation and try again.",
  };
}

export type SendBody = {
  credentialMode?: "api-key" | "runtime";
  familiarId: string;
  prompt?: string;
  /** Per-send client token for /api/chat/stop — lets Stop target this run
   *  before the server has assigned/echoed a conversation id. */
  runId?: string;
  groupRoomId?: string;
  /** Content key of a handoff this new chat delivers. The server starts one
   *  chat per handoff, familiar and project, and refuses a repeat (#6630). */
  handoffDigest?: string;
  sessionId?: string;
  /** A Board handoff or Group Chat dispatch can reserve Cave's stable id before any harness
   * session exists. Start its first turn fresh instead of treating that id as
   * a harness resume token. */
  startNewConversation?: boolean;
  projectRoot?: string;
  noProject?: boolean;
  modelOverride?: string;
  modelOverrideScope?: "next-message" | "session" | "runtime-default";
  reasoningEffort?: string;
  responseSpeed?: string;
  /** Selected-model capability controls. Legacy fields above are accepted for
   * historical clients but are never treated as universal provider settings. */
  modelControls?: ModelControlValues;
  /** Composer Access chip: "full" (default) or "read". Forwarded to
   *  `coven run --permission` (mapped to the harness's native sandbox flag)
   *  only when the installed CLI advertises it; "full" is left implicit so the
   *  harness keeps its default sandbox rather than being widened. */
  permissionMode?: string;
  /** Composer Host chip: "local" or a REGISTERED ssh host id from /api/hosts.
   *  Resolved against the server-side registry (config.remoteHosts ∪ familiar
   *  runtime bindings) — an unregistered host is rejected fail-closed, and the
   *  remote command always comes from the registry, never this field. Absent ⇒
   *  a conversation recorded on an ssh host stays pinned there, else the
   *  familiar's own runtime binding decides. */
  runtimeHost?: string;
  attachments?: ChatAttachment[];
  /** Connectors the user turned on for this chat (allowlisted ids such as
   *  "github"). Credentials never travel in the body; see
   *  src/lib/connectors.ts. Unknown ids are dropped. */
  connectors?: string[];
  /** Repo-relative paths the user @-mentioned in the composer (CHAT-D1-04). */
  mentionedFiles?: string[];
  /** Project root the mentions are relative to — resumed sessions don't carry
   * projectRoot in the body, so the composer sends the root it knows. */
  mentionedFilesRoot?: string;
  /** Branching: when set, the new user turn is parented here (its prior
   *  sibling stays in the tree) and the new assistant turn becomes the tip.
   *  Explicit null means "branch at the root" (sibling of a root turn) and is
   *  distinct from the field being absent (a normal, non-branch send). */
  parentTurnId?: string | null;
  /** Provenance for a brand-new conversation (e.g. "eval"). Stamped on the
   *  conversation file once, when it's first created. */
  origin?: SessionOrigin;
  /** The workflow builder's draft when this chat is attached to it (#6821).
   *  Untrusted: re-validated and bounded by parseWorkflowBuilderContext. It
   *  only adds prompt context; it authorizes nothing. */
  workflowBuilder?: unknown;
};

export type OfflineChatQueuePayload = Pick<
  SendBody,
  | "familiarId"
  | "projectRoot"
  | "runId"
  | "modelOverride"
  | "modelOverrideScope"
  | "reasoningEffort"
  | "responseSpeed"
  | "modelControls"
  | "mentionedFiles"
  | "mentionedFilesRoot"
  | "parentTurnId"
  | "origin"
> & {
  prompt: string;
  sessionId: string;
  userTurnId: string;
  attachments: ChatAttachment[];
  responseMetadata: ChatResponseMetadata;
};

export type ChatSendRouteDependencies = {
  openClawGatewayCredentialStore?: OpenClawDeviceCredentialStore;
  /**
   * Slice 2 (issue #4892) route-input seam: the discovered OpenClaw gateway
   * record this turn's bridge negotiation runs against. Raw and untrusted —
   * it is validated by the negotiation, never by the caller's claim. When it
   * is absent, the Gateway dispatch's authenticated hello provides the
   * discovered record instead.
   */
  openClawBridgeDiscovery?: unknown;
  /**
   * Registry-bundle seam: a candidate compatibility profile bundle to adopt
   * in place of the built-in profile. Verified (ed25519 signature, expiry,
   * checkpoint, rollback) before use; a failing bundle never replaces the
   * conversation's last validated set. No network: the caller supplies the
   * bytes (inline or from an offline cache).
   */
  openClawRegistryBundle?: unknown;
  openClawRegistryBundleSource?: "inline" | "cache";
  openClawRegistryPublicKeys?: OpenClawRegistryKeyring;
  openClawRegistryCheckpoint?: OpenClawRegistryCheckpoint;
};

// Slice 2 (issue #4892): per-conversation bridge negotiation state. The
// negotiation ledger remembers each conversation's last validated schema so a
// degraded turn can never adopt an unvalidated discovery; the registry ledger
// remembers each conversation's last validated bundle so a failing candidate
// never rolls the validated set back.

// Hook-line shapes emitted by codex/claude harnesses while a tool runs.
// Examples:
//   hook: tool_use Bash {...}
//   hook: pre_tool_use Edit { ... }
//   hook: post_tool_use Bash {... exitCode: 0 ...}
export const TOOL_HOOK_RE =
  /^hook:\s+(?:pre_tool_use|post_tool_use|tool_use)\s+(\S+)(?:\s+(.*))?$/;

export async function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/** Chat sidebar attention (task 3): every assistant-turn persistence path
 *  calls this exactly once, immediately before building the persisted turn,
 *  so an explicit `<coven:attention reason="...">` marker becomes a durable
 *  `attentionRequest` stamp instead of leaking into the saved transcript
 *  text. Returns the marker-stripped text unconditionally and a nullable
 *  request the caller clones onto its OWN copy of `responseMetadata` — never
 *  mutate `responseMetadata` in place here, since the same object is reused
 *  for the SSE `done` event emitted right after persistence. */
function prepareAttentionRequest(args: {
  text: string;
  sessionId: string;
  turnId: string;
  requestedAt: string;
  incomplete?: boolean;
}): {
  text: string;
  request: ChatResponseMetadata["attentionRequest"] | null;
} {
  const approveSplit = protectApproveMarkers(projectLegacyAssistantText(args.text, args.incomplete));
  const { visible: visibleBody } = splitReasoning(approveSplit.text);
  const { visible, request: marker } = args.incomplete
    ? extractIncompleteChatAttentionMarker(visibleBody)
    : extractChatAttentionMarker(visibleBody);
  return {
    text: approveSplit.restore(visible, true),
    request: marker
      ? {
          sessionId: args.sessionId,
          turnId: args.turnId,
          requestedAt: args.requestedAt,
          reason: marker.reason,
        }
      : null,
  };
}

function attentionClearOperationForTurn(
  value: unknown,
): Pick<ChatTurn, "attentionClearOperationId"> {
  const operationId = normalizeChatAttentionOperationId(value);
  return operationId ? { attentionClearOperationId: operationId } : {};
}

/** Set a session title from the first-turn stub path with auto-provenance,
 *  atomically skipping when a manual title is already present. Best effort. */
export async function setDefaultStubTitleAuto(sessionId: string, title: string): Promise<void> {
  const autoDefaults = new Set([defaultChatTitleForSession(sessionId)]);
  await setSessionTitleAutoIfOwned(sessionId, title, autoDefaults).catch(() => {
    console.warn("[chat-title] initial title persistence failed");
  });
}

/** Auto-name a thread from its first user/assistant exchange with a short
 *  summary title. Derives the title from the settled conversation first (so
 *  the ownership check never races with a manual rename made during the
 *  loadConversation await), then atomically writes only when the title is still
 *  absent, a known auto default, or auto-owned via provenance. Best effort:
 *  failures leave the default title in place. */
export async function autoNameSessionFromFirstExchange(
  sessionId: string,
  promptText: string,
): Promise<void> {
  try {
    const state = await loadState();
    const conversation = await loadConversation(sessionId);
    const turns = conversation?.activeLeafId
      ? resolveActivePath(conversation.turns, conversation.activeLeafId)
      : conversation?.turns ?? [];
    const firstUser = turns.find((t) => t.role === "user")?.text ?? promptText;
    const firstAssistant =
      turns.find((t) => t.role === "assistant" && !t.isError && !t.cancelled)?.text ?? null;
    const summary = chatSummaryTitle({ userText: firstUser, assistantText: firstAssistant });
    if (!summary) return;

    // Atomic ownership check + write: recognizes auto-derived defaults from both
    // the stub path (chatTitleFromPrompt, chatSummaryTitle) and the neutral default,
    // so a manual rename made at any point always wins.
    const autoDefaults = new Set(
      [
        chatTitleFromPrompt(promptText),           // legacy prompt-derived default
        chatSummaryTitle({ userText: promptText }), // concise summary from prompt alone
        legacyChatSummaryTitle(promptText),         // the same, before #7104
        defaultChatTitleForSession(sessionId),      // "New chat"
      ].filter((t): t is string => Boolean(t)),
    );
    await setSessionTitleAutoIfOwned(
      sessionId, summary, autoDefaults, true,
      sessionTitleRevision(state, sessionId), state.sessionTitles[sessionId],
    );
  } catch {
    console.warn("[chat-title] first-exchange naming failed");
  }
}

/**
 * Periodic, context-aware rename (chat-auto-rename.ts). Controlled by the
 * `chatAutoRename` policy: once a thread reaches a multiple of `everyTurns`
 * assistant turns, re-derive its title from the LATEST exchange so a long
 * conversation's name tracks where it actually went. Preserves manual titles
 * under the configured ownership policy, and always fences newer writes. Any
 * failure leaves the current title in place. `firstPromptText` seeds the set of
 * auto-derived defaults the first-exchange name may have left behind.
 */
export async function maybeAutoRenameFromContext(
  sessionId: string,
  firstPromptText: string,
): Promise<void> {
  try {
    const config = await loadConfig();
    const policy = normalizeChatAutoRenamePolicy(config.chatAutoRename);
    if (!policy.enabled) return;

    const state = await loadState();
    const conversation = await loadConversation(sessionId);
    const turns = conversation?.activeLeafId
      ? resolveActivePath(conversation.turns, conversation.activeLeafId)
      : conversation?.turns ?? [];
    const latestDialogueTurn = turns.findLast((turn) => turn.role === "user" || turn.role === "assistant");
    if (
      latestDialogueTurn?.role !== "assistant" ||
      latestDialogueTurn.isError || latestDialogueTurn.cancelled || !latestDialogueTurn.text.trim()
    ) return;
    const assistantTurns = turns.filter((t) => t.role === "assistant" && !t.isError && !t.cancelled).length;
    if (!isRenameDueAtTurn(assistantTurns, policy.everyTurns)) return;

    const recent = turns.flatMap((turn, index) =>
      turn.role === "assistant" && !turn.isError && !turn.cancelled
        ? [{ userText: turns.slice(0, index).findLast((t) => t.role === "user")?.text ?? null, assistantText: turn.text }]
        : []).slice(-policy.everyTurns).reverse();
    const next = renameTitleFromRecentExchanges(recent);
    if (!next) return;
    if (!hasMaterialTitleChange(state.sessionTitles[sessionId] ?? conversation?.title, next)) return;

    const firstPrompt = turns.find((t) => t.role === "user")?.text ?? firstPromptText;
    const autoDefaults = new Set(
      [
        defaultChatTitleForSession(sessionId),
        chatTitleFromPrompt(firstPrompt),
        chatSummaryTitle({ userText: firstPrompt }),
        legacyChatSummaryTitle(firstPrompt),
      ].filter(
        (t): t is string => Boolean(t),
      ),
    );
    await setSessionTitleAutoIfOwned(
      sessionId,
      next,
      autoDefaults,
      policy.preserveManualTitles,
      sessionTitleRevision(state, sessionId),
      state.sessionTitles[sessionId],
    );
  } catch {
    console.warn("[chat-title] periodic naming failed");
  }
}

export async function maybeQueueOfflineChat(args: {
  body: SendBody;
  config: CaveConfig;
  promptText: string;
  persistedAttachments: ChatAttachment[];
  responseMetadata: ChatResponseMetadata;
}): Promise<Response | null> {
  const state = await loadState();
  const travelStatus = deriveTravelClientStatus({
    multiHost: args.config.multiHost,
    travel: state.travel,
    hubReachable: state.travel.hubUnreachableSince ? false : null,
  });
  if (travelStatus.authority !== "travel-local") return null;
  if (args.responseMetadata.inferenceSupportTier === "native-byok") {
    return NextResponse.json({
      ok: false,
      code: "inference_route_unavailable",
      error: "Reconnect to the selected local runtime before sending with this API key.",
    }, { status: 409 });
  }

  const sessionId = args.body.sessionId ?? crypto.randomUUID();
  const queuedUserTurnId = crypto.randomUUID();
  const queuedModelIntent = offlineQueuedModelIntent({
    body: args.body,
    responseMetadata: args.responseMetadata,
  });
  const payload: OfflineChatQueuePayload = {
    familiarId: args.body.familiarId,
    prompt: args.promptText,
    sessionId,
    userTurnId: queuedUserTurnId,
    projectRoot: args.body.projectRoot,
    runId: args.body.runId,
    modelOverride: queuedModelIntent.modelOverride,
    modelOverrideScope: queuedModelIntent.modelOverrideScope,
    reasoningEffort: args.body.reasoningEffort,
    responseSpeed: args.body.responseSpeed,
    modelControls: args.body.modelControls,
    attachments: args.persistedAttachments,
    mentionedFiles: args.body.mentionedFiles,
    mentionedFilesRoot: args.body.mentionedFilesRoot,
    parentTurnId: args.body.parentTurnId,
    origin: args.body.origin,
    responseMetadata: args.responseMetadata,
  };
  const queued = await enqueueOfflineTravelItem({
    kind: "chat",
    summary: chatSummaryTitle({ userText: args.promptText }) ?? `Offline chat with ${args.body.familiarId}`,
    payload,
  });
  await persistQueuedOfflineConversation({
    sessionId,
    familiarId: args.body.familiarId,
    harness: args.responseMetadata.harness ?? bindingFor(args.config, args.body.familiarId).harness,
    ...(args.responseMetadata.inferenceRouteId
      ? { inferenceRouteId: args.responseMetadata.inferenceRouteId }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(args.responseMetadata, "model")
      ? { model: args.responseMetadata.model ?? undefined }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(args.responseMetadata, "runtime")
      ? { runtime: args.responseMetadata.runtime ?? undefined }
      : {}),
    title: chatSummaryTitle({ userText: args.promptText }) ?? defaultChatTitleForSession(sessionId),
    ...(args.body.origin ? { origin: args.body.origin } : {}),
    createdAt: queued.createdAt,
    userTurn: {
      id: queuedUserTurnId,
      text: args.promptText,
      ...(args.persistedAttachments.length ? { attachments: args.persistedAttachments } : {}),
      ...attentionClearOperationForTurn(args.body.runId),
      ...persistedTurnControls(args.body, args.responseMetadata.retryModel),
      ...(args.body.parentTurnId !== undefined ? { parentId: args.body.parentTurnId } : {}),
    },
  });

  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      const push = (event: StreamEvent) => controller.enqueue(chatSse(event));
      push({ kind: "session", sessionId });
      push({ kind: "user", text: args.promptText });
      push({
        kind: "progress",
        ...projectProgressDetails({ id: "queued-offline", label: "Queued for travel sync", detail: `${travelStatus.reason}: ${queued.id}` }),
        status: "done",
      });
      push({
        kind: "done",
        isError: false,
        sessionId,
        responseMetadata: args.responseMetadata,
      });
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  });
}

export function finalizeRuntimeHandoff(
  conversation: ConversationFile,
  succeeded: boolean,
  epoch: string | null,
): void {
  const handoff = conversation.pendingRuntimeHandoff;
  if (!handoff || !succeeded) return;
  // Finalize only the marker that selected this turn. A runtime picked while
  // the turn was still in flight owns its own boundary: consuming it here
  // would move the conversation to a target that never ran and clear the
  // fresh-start that target is still waiting for.
  if (runtimeHandoffEpoch(handoff) !== epoch) return;
  conversation.harness = canonicalHarnessId(handoff.toHarness);
  delete conversation.pendingRuntimeHandoff;
}

export type ChatRunAdmission = {
  groupReply?: { roomId: string; runId: string };
  /** The chat reserved for a handoff, given back if the send is refused. */
  handoffChat?: string;
  handle: ChatRunHandle | null;
  /** The saved chat a message was sent to; absent for Cave's own hidden runs. */
  sentToChat?: string;
  streamOwnsAdmission: boolean;
  transportRegistered: boolean;
};

export function registerAdmittedChatRun(
  admission: ChatRunAdmission,
  keys: Array<string | null | undefined>,
  kill: () => void,
  options: { runId?: string | null },
): ChatRunHandle {
  if (admission.handle) {
    addChatRunKeys(admission.handle, keys);
    setChatRunStopHandler(admission.handle, kill);
  } else {
    admission.handle = registerChatRun(keys, kill, options);
  }
  admission.transportRegistered = true;
  return admission.handle;
}

// A stream can return before its asynchronous setup completes. Early returns
// and setup failures release admission; an attached transport owns cleanup
// until its existing completion/persistence path settles the run.
export async function startAdmittedChatStream(
  admission: ChatRunAdmission,
  start: () => Promise<void>,
): Promise<void> {
  admission.streamOwnsAdmission = true;
  try {
    await start();
  } finally {
    if (!admission.transportRegistered && admission.handle) unregisterChatRun(admission.handle);
  }
}


export { attentionClearOperationForTurn, prepareAttentionRequest };
