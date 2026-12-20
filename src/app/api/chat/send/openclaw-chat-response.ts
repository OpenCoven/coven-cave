import { projectProgressDetails } from "@/lib/server/chat-display-projection";

import { randomUUID } from "node:crypto";

import { runtimeIdentityForLaunch } from "@/lib/chat-runtime-identity";
import { runtimeActivityForAdapter } from "@/lib/chat-runtime-activity";
import { spawn } from "node:child_process";

import { stripAnsi } from "@/lib/ansi";
import { recordSessionFamiliar } from "@/lib/cave-config";
import { chatSummaryTitle, defaultChatTitleForSession } from "@/lib/cave-chat-titles";

import { type ChatAttachment } from "@/lib/chat-attachments";

import {
  flattenToolResultContent,
  formatToolInputValue,
  toolTextCorrection,
  toPersistedTools,
  ToolCallTracker,
} from "@/lib/chat-tool-events";

import { evaluateRuntimeAvailability, localRuntimeLaunchError } from "@/lib/runtime-availability";

import { redactSecretText, redactSecretsDeep } from "@/lib/secret-redaction";

import {
  markChatRunProjectionSettled,
  markChatRunTransportSettled,
  registerChatRun,
  unregisterChatRun,
  addChatRunKeys,
} from "@/lib/server/chat-stop-registry";
import { openRunBuffer, type RunBufferHandle, type RunStreamHooks } from "@/lib/server/chat-stream-buffer";

import { ChatProjectLaunchError } from "@/lib/server/chat-project-launch";

import { openClawLaunchCommand, openClawSpawnEnv } from "@/lib/openclaw-bin";
import { dispatchOpenClawGatewayTurn, openClawGatewayPairedDeviceAuthStatus } from "@/lib/openclaw-gateway";
import type { OpenClawDeviceCredentialStore } from "@/lib/server/openclaw-device-credentials";
import {
  OpenClawAgentResolutionError,
  OpenClawBridgeNegotiationLedger,
  createOpenClawBridgeToolProjector,
  extractOpenClawSessionId,
  extractOpenClawText,
  hasValidOpenClawPayloadEnvelope,
  isOpenClawGatewayCredentialFailure,
  openClawAgentArgs,
  openClawBridgeCapabilitiesFromNegotiation,
  openClawBridgeNegotiationDiagnostic,
  openClawCliExecutionMode,
  openClawRuntimeBridge,
  openClawSessionKey,
  resolveOpenClawAgentBinding,
  type OpenClawAgentJson,
  type OpenClawBridgeNegotiation,
  type OpenClawBridgeToolProjector,
} from "@/lib/openclaw-bridge";
import { adoptOpenClawRegistryProfileBundle, OpenClawRegistryBundleLedger } from "@/lib/openclaw-registry-bundle";
import type { OpenClawRegistryCheckpoint, OpenClawRegistryKeyring } from "@/lib/openclaw-compatibility";

import {
  createConversationStub,
  loadConversation,
  saveConversation,
  stripConversationStubTurn,
  withConversationLock,
} from "@/lib/cave-conversations";
import { dispatchTaskOnFirstSend } from "@/lib/server/task-first-send";

import { captureWorkBranch, cwdFromConversationRuntime } from "@/lib/server/chat-work-branch";
import { latestPrUrlFromText } from "@/lib/chat-pr-link";

import { cleanModelId, type ChatModelState } from "@/lib/chat-model-state";

import type { ChatResponseMetadata } from "@/lib/chat-response-metadata";

import { LegacyReasoningStreamProjection, projectLegacyAssistantText, projectLegacyToolOffsets } from "@/lib/server/legacy-reasoning-projection";
import type { StreamEvent } from "@/lib/stream-events";

import {
  modelIntentForSend,
  persistedTurnControls,
  persistSendModelIntent,
  turnRetryModel,
} from "./chat-send-models";

import { chatSse, startChatSseHeartbeat } from "./chat-send-sse";

import { resolveOpenClawGatewayOutcome } from "./openclaw-gateway-outcome";

import {
  attentionClearOperationForTurn,
  autoNameSessionFromFirstExchange,
  CHAT_DETACH_MAX_MS,
  finalizeRuntimeHandoff,
  maybeAutoRenameFromContext,
  prepareAttentionRequest,
  registerAdmittedChatRun,
  setDefaultStubTitleAuto,
  sleep,
  startAdmittedChatStream,
  type ChatRunAdmission,
  type SendBody,
} from "./chat-send-helpers";

const openClawBridgeNegotiationLedger = new OpenClawBridgeNegotiationLedger();
const openClawRegistryBundleLedger = new OpenClawRegistryBundleLedger();

export function openClawChatResponse(args: {
  admission: ChatRunAdmission;
  assertLaunchFoldersUnchanged: () => Promise<void>;
  req: Request;
  body: SendBody;
  promptText: string;
  harnessPrompt: string;
  attachments: ChatAttachment[];
  cwd: string;
  desiredModel: string;
  modelState: ChatModelState;
  initialModelIntent: string | null;
  ownsFirstExchangeTitle: boolean;
  gatewaySessionKey?: string;
  /** Marker that selected this turn; only it may be finalized on success. */
  runtimeHandoffEpoch?: string | null;
  openClawGatewayCredentialStore?: OpenClawDeviceCredentialStore;
  openClawBridgeDiscovery?: unknown;
  openClawRegistryBundle?: unknown;
  openClawRegistryBundleSource?: "inline" | "cache";
  openClawRegistryPublicKeys?: OpenClawRegistryKeyring;
  openClawRegistryCheckpoint?: OpenClawRegistryCheckpoint;
}): Response {
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => startAdmittedChatStream(args.admission, async () => {
      let closed = false;
      // A user "stop" aborts the request while the OpenClaw child is still
      // running; its late `close`/`error` handlers keep calling push after the
      // client stream has been cancelled. Guard every enqueue so those tail
      // events are dropped instead of throwing ERR_INVALID_STATE on a closed
      // controller (mirrors the native coven-run stream below).
      const displayProjection = new LegacyReasoningStreamProjection();
      const push = (incoming: StreamEvent) => {
        for (const event of displayProjection.project(incoming)) {
          // Tee EVERY event through the per-run ring first (cave-h40l): the
          // buffer is what makes a dropped client resumable, so it must see
          // events even after the original transport closed. The returned seq
          // rides the SSE `id:` so live clients always hold a resume cursor.
          const seq = runBuffer?.record(event);
          if (closed || args.req.signal.aborted) continue;
          try {
            controller.enqueue(chatSse(event, seq));
          } catch (error) {
            closed = true;
            if (!args.req.signal.aborted) console.warn("Failed to enqueue chat stream event", error);
          }
        }
      };
      let runBuffer: RunBufferHandle | null = null;
      let runStreamHooks: RunStreamHooks | null = null;
      let hasLiveStreamTail = false;
      const pushProgress = (
        id: string,
        label: string,
        status: "running" | "done" | "notice" | "error",
        detail?: string,
        durationMs?: number,
      ) =>
        push({
          kind: "progress",
          ...projectProgressDetails({ id, label, detail }),
          status,
          ...(durationMs != null ? { durationMs } : {}),
        });
      const heartbeat = startChatSseHeartbeat(controller, () => closed || args.req.signal.aborted);
      const close = () => {
        runBuffer?.finish();
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          /* already */
        }
      };

      push({ kind: "user", text: args.promptText });

      const startedAt = Date.now();
      // New chats mint their identity here; continuing chats reuse the one
      // the client got back on the first turn. The gateway session is keyed
      // off this id, so it survives OpenClaw's internal session-id rotation.
      const conversationId = args.body.sessionId ?? crypto.randomUUID();
      // Gateway dispatch may drain accepted events before its promise returns.
      // Register replay first, then bind the selected transport's stop hooks.
      // CLI fallback keeps the same buffer and already-published cursors.
      const replayKeys = [args.body.runId, conversationId];
      const replayOwner = args.admission.handle ?? registerChatRun(
        replayKeys, () => {}, { runId: args.body.runId },
      );
      args.admission.handle = replayOwner;
      addChatRunKeys(replayOwner, replayKeys);
      // Keep transportRegistered false until a transport is bound, so setup
      // failures still release this early owner in startAdmittedChatStream.
      runBuffer = openRunBuffer(replayKeys, {
        attach: () => { hasLiveStreamTail = true; runStreamHooks?.attach(); },
        detach: () => { hasLiveStreamTail = false; runStreamHooks?.detach(); },
      }, replayOwner);
      const gatewaySessionKey = args.gatewaySessionKey ?? openClawSessionKey(conversationId);
      const ownsFirstExchangeTitle = args.ownsFirstExchangeTitle;
      pushProgress("openclaw-resolve", "Resolving OpenClaw agent", "running");
      let agentBinding;
      try {
        agentBinding = await resolveOpenClawAgentBinding(args.body.familiarId);
      } catch (error) {
        if (error instanceof OpenClawAgentResolutionError) {
          pushProgress("openclaw-resolve", "OpenClaw agent resolution failed", "error", error.message);
          push({ kind: "error", code: error.code, message: error.message });
          push({
            kind: "done",
            durationMs: Date.now() - startedAt,
            isError: true,
          });
          close();
          return;
        }
        throw error;
      }
      const agentId = agentBinding.openclawAgentId;
      pushProgress("openclaw-resolve", "OpenClaw agent resolved", "done", `${agentId} (${agentBinding.source})`);
      const responseMetadata: ChatResponseMetadata = {
        familiarId: args.body.familiarId,
        harness: "openclaw",
        runtimeIdentity: runtimeIdentityForLaunch("openclaw", null, runtimeActivityForAdapter("unknown")),
        model: args.desiredModel,
        runtime: `local:${args.cwd}`,
        requestedModel: args.body.modelOverride === ""
          ? ""
          : cleanModelId(args.body.modelOverride) ?? undefined,
        desiredModel: args.desiredModel,
        confirmedModel: undefined,
        retryModel: turnRetryModel({ requestedModel: args.body.modelOverride }),
        modelSource: args.modelState.source,
        modelApplicationState: args.modelState.applicationState,
        modelApplicationReason: args.modelState.reason,
        openclawAgentId: agentBinding.openclawAgentId,
        openclawAgentSource: agentBinding.source,
        caveSessionId: conversationId,
        gatewaySessionId: undefined,
        sessionKey: gatewaySessionKey,
      };
      push({ kind: "response_metadata", responseMetadata: { ...responseMetadata } });

      // Slice 2 (issue #4892): per-conversation bridge negotiation. The
      // discovered gateway record arrives through existing seams — the route
      // input seam below, or the Gateway dispatch's authenticated hello —
      // never stdout parsing, and no live OpenClaw call happens here. The
      // negotiated outcome (not the hardcoded bridge capability flags)
      // decides whether this turn may stream structured tool activity; a
      // degraded turn stays on plain chat and surfaces one visible,
      // value-free diagnostic on the same progress channel as every other
      // gateway outcome message.
      const registryAdoption = adoptOpenClawRegistryProfileBundle({
        conversationId,
        bundle: args.openClawRegistryBundle,
        ...(args.openClawRegistryBundleSource
          ? { source: args.openClawRegistryBundleSource }
          : {}),
        ...(args.openClawRegistryPublicKeys
          ? { publicKeys: args.openClawRegistryPublicKeys }
          : {}),
        ...(args.openClawRegistryCheckpoint
          ? { checkpoint: args.openClawRegistryCheckpoint }
          : {}),
        ledger: openClawRegistryBundleLedger,
      });
      const negotiationProfiles = registryAdoption.outcome === "adopted"
        ? registryAdoption.validated.profiles
        : registryAdoption.profiles;
      if (registryAdoption.outcome === "retained" && registryAdoption.diagnostic !== "registry-bundle-absent") {
        // A candidate bundle failed validation: the conversation keeps its
        // last validated set (or the built-in profile) and the rejection is
        // visible without carrying any bundle payload.
        pushProgress(
          "openclaw-registry-bundle",
          "OpenClaw registry bundle rejected",
          "notice",
          registryAdoption.diagnostic,
        );
      }
      const negotiateOpenClawTurn = (discovery: unknown): OpenClawBridgeNegotiation =>
        openClawRuntimeBridge.negotiateSession
          ? openClawRuntimeBridge.negotiateSession({
              conversationId,
              discovery,
              profiles: negotiationProfiles,
              ledger: openClawBridgeNegotiationLedger,
            })
          : {
              // A runtime bridge without the optional negotiation hook
              // defaults to plain chat for every conversation.
              outcome: "degraded",
              diagnostic: "gateway-discovery-unavailable",
              gatewayVersion: null,
              protocol: null,
              discoveredSchemaHash: null,
              capabilities: { streaming: false, toolEvents: false },
            };
      // Active projector for this turn: created from the negotiated outcome
      // that decided tool projection, and null whenever the turn is plain
      // chat (degraded negotiation) so no tool activity can stream.
      let bridgeProjector: OpenClawBridgeToolProjector | null = null;
      let negotiationDegradedDiagnostic: string | null = null;
      let negotiatedGatewayVersion: string | null = null;
      let negotiatedGatewayProfile: string | null = null;
      const negotiateFromDiscoveredRecord = (discovery: unknown): OpenClawBridgeNegotiation => {
        const negotiation = negotiateOpenClawTurn(discovery);
        negotiatedGatewayVersion = negotiation.gatewayVersion;
        negotiatedGatewayProfile = negotiation.outcome === "structured" ? negotiation.profileId : null;
        bridgeProjector = negotiation.outcome === "structured"
          ? createOpenClawBridgeToolProjector(negotiation)
          : null;
        negotiationDegradedDiagnostic = openClawBridgeNegotiationDiagnostic(negotiation);
        return negotiation;
      };
      let seamNegotiation: OpenClawBridgeNegotiation | null = null;
      if (args.openClawBridgeDiscovery !== undefined) {
        seamNegotiation = negotiateFromDiscoveredRecord(args.openClawBridgeDiscovery);
        const seamDiagnostic = openClawBridgeNegotiationDiagnostic(seamNegotiation);
        if (seamDiagnostic) {
          pushProgress(
            "openclaw-negotiation",
            "OpenClaw tool activity unavailable",
            "notice",
            seamDiagnostic,
          );
          negotiationDegradedDiagnostic = null;
        }
      }

      // Gateway dispatch owns a turn only after it returns the authoritative
      // run id. Until then this branch leaves the existing CLI bridge as the
      // safe compatibility fallback; after a request might have reached the
      // Gateway it deliberately never starts a second CLI turn.
      let gatewayAssistantText = "";
      let gatewayAssistantTextEmitted = false;
      const observationRunId = randomUUID();
      const gatewayToolTracker = new ToolCallTracker(Date.now, "openclaw:", () => ({
        runId: observationRunId, harness: "openclaw", version: negotiatedGatewayVersion, protocol: negotiatedGatewayProfile,
      }));
      // The negotiated outcome decides the turn's tool behavior. With a seam
      // record the negotiation already ran; without one the Gateway dispatch
      // negotiates against its own authenticated hello before dispatching.
      let gatewayToolProjectionEnabled = seamNegotiation
        ? openClawBridgeCapabilitiesFromNegotiation(seamNegotiation).toolEvents
        : true;
      let gatewayCompatibilityDiagnosticSent = false;
      const settleOpenGatewayTools = (output: string) => {
        for (const tool of gatewayToolTracker.failOpenCalls(output)) {
          push({ kind: "tool_use", ...tool });
        }
      };
      // Slice 2 (issue #4892): every Gateway tool frame streams through the
      // negotiation's bridge projector first. It fail-closes unknown shapes,
      // pauses after the first violation, and projects nothing for a
      // degraded (plain-chat) negotiation — so an event that projects empty
      // never reaches tool activity or persistence.
      const projectOpenClawGatewayToolEvent = (
        event:
          | { kind: "tool_start"; id: string; name: string; input: unknown; seq: number }
          | { kind: "tool_progress"; id: string; output: unknown; seq: number }
          | { kind: "tool_end"; id: string; name: string; output: unknown; isError: boolean; seq: number },
      ): boolean => {
        const projector = bridgeProjector;
        if (!projector) return false;
        return projector.project(event).length > 0;
      };
      const gatewayAuth = openClawGatewayPairedDeviceAuthStatus(
        args.openClawGatewayCredentialStore,
      );
      try {
        await args.assertLaunchFoldersUnchanged();
      } catch (error) {
        if (!(error instanceof ChatProjectLaunchError)) throw error;
        push({ kind: "error", code: error.code, message: error.message });
        push({ kind: "done", durationMs: Date.now() - startedAt, isError: true, responseMetadata });
        runBuffer?.finish();
        close();
        return;
      }
      const gatewayDispatch = gatewayAuth.available
        ? await dispatchOpenClawGatewayTurn({
        sessionKey: gatewaySessionKey,
        agentId,
        message: args.harnessPrompt,
        // A direct Gateway turn is only safe when Cave has the caller's
        // stable request id. Reusing it as Gateway's idempotency key makes a
        // retry observable to the Gateway instead of creating another run.
        idempotencyKey: args.body.runId ?? "",
        credentialStore: args.openClawGatewayCredentialStore,
        // Unless the route-input seam already negotiated this turn (and
        // degraded it to plain chat), the dispatch negotiates the
        // conversation against its own authenticated hello record before
        // any tool event may stream.
        ...(seamNegotiation && seamNegotiation.outcome !== "structured"
          ? {}
          : {
              negotiateSession: negotiateFromDiscoveredRecord,
              negotiationProfiles,
            }),
        onEvent: (event) => {
          if (event.kind === "compatibility") {
            responseMetadata.runtimeIdentity = {
              ...responseMetadata.runtimeIdentity!,
              activity: { ...runtimeActivityForAdapter("gateway", false, false), tools: "disabled" },
            };
            push({ kind: "response_metadata", responseMetadata: { ...responseMetadata } });
            if (gatewayToolProjectionEnabled) {
              gatewayToolProjectionEnabled = false;
              settleOpenGatewayTools("[OpenClaw tool activity became incompatible]");
            }
            if (gatewayCompatibilityDiagnosticSent) return;
            gatewayCompatibilityDiagnosticSent = true;
            const fingerprint =
              event.fingerprint && /^[0-9a-f]{16}$/i.test(event.fingerprint)
                ? event.fingerprint.toLowerCase()
                : undefined;
            pushProgress(
              "openclaw-tool-compatibility",
              "OpenClaw tool activity needs an update",
              "notice",
              `${event.code}${fingerprint ? ` (${fingerprint})` : ""}`,
            );
            return;
          }
          if (event.kind === "tool_start" && gatewayToolProjectionEnabled) {
            if (!projectOpenClawGatewayToolEvent(event)) return;
            const rawInput = formatToolInputValue(redactSecretsDeep(event.input));
            const input = rawInput === undefined ? undefined : redactSecretText(rawInput);
            const tool = gatewayToolTracker.envelopeToolStart(
              event.id,
              event.name,
              input,
              gatewayAssistantText.length,
            );
            if (tool) push({ kind: "tool_use", ...tool });
            const pendingProgress = gatewayToolTracker.consumePendingEnvelopeProgress(event.id);
            if (pendingProgress) push({ kind: "tool_use", ...pendingProgress });
            const pendingResult = gatewayToolTracker.consumePendingEnvelopeResult(event.id);
            if (pendingResult) push({ kind: "tool_use", ...pendingResult });
            return;
          }
          if (event.kind === "tool_progress" && gatewayToolProjectionEnabled) {
            if (!projectOpenClawGatewayToolEvent(event)) return;
            const safeOutput = redactSecretsDeep(event.output);
            const rawOutput = flattenToolResultContent(safeOutput);
            const output = rawOutput === undefined ? undefined : redactSecretText(rawOutput);
            const tool = gatewayToolTracker.envelopeToolProgress(
              event.id,
              output,
            );
            if (tool) push({ kind: "tool_use", ...tool });
            return;
          }
          if (event.kind === "tool_end" && gatewayToolProjectionEnabled) {
            if (!projectOpenClawGatewayToolEvent(event)) return;
            const safeOutput = redactSecretsDeep(event.output);
            const rawOutput = flattenToolResultContent(safeOutput);
            const output = rawOutput === undefined ? undefined : redactSecretText(rawOutput);
            const tool = gatewayToolTracker.envelopeToolResult(
              event.id,
              output,
              event.isError,
            );
            if (tool) {
              push({ kind: "tool_use", ...tool });
              return;
            }
            if (!gatewayToolTracker.hasSettledEnvelopeId(event.id)) {
              const started = gatewayToolTracker.envelopeToolUse(
                event.id,
                event.name,
                undefined,
                gatewayAssistantText.length,
              );
              if (started) push({ kind: "tool_use", ...started });
              const pendingProgress = gatewayToolTracker.consumePendingEnvelopeProgress(event.id);
              if (pendingProgress) push({ kind: "tool_use", ...pendingProgress });
              const pendingResult = gatewayToolTracker.consumePendingEnvelopeResult(event.id);
              if (pendingResult) push({ kind: "tool_use", ...pendingResult });
            }
            return;
          }
          if (event.kind === "status") {
            pushProgress("openclaw-gateway", "OpenClaw Gateway", "running", event.phase);
            return;
          }
          if (event.kind === "delta") {
            if (event.replace) {
              const correction = toolTextCorrection(gatewayAssistantText, event.text);
              if (correction) {
                gatewayToolTracker.rebaseTextOffsets(correction.after, correction.delta);
              }
              gatewayAssistantText = event.text;
              gatewayAssistantTextEmitted = true;
              push({
                kind: "assistant_replace",
                text: event.text,
                ...(correction ? { toolOffsetCorrection: correction } : {}),
              });
              return;
            }
            gatewayAssistantText += event.text;
            gatewayAssistantTextEmitted = true;
            push({ kind: "assistant_chunk", text: event.text });
            return;
          }
          if (event.kind === "final" && event.text) {
            if (gatewayAssistantText !== event.text) {
              const correction = toolTextCorrection(gatewayAssistantText, event.text);
              if (correction) {
                gatewayToolTracker.rebaseTextOffsets(correction.after, correction.delta);
              }
              if (gatewayAssistantTextEmitted) {
                push({
                  kind: "assistant_replace",
                  text: event.text,
                  ...(correction ? { toolOffsetCorrection: correction } : {}),
                });
              }
            }
            gatewayAssistantText = event.text;
          }
          if (event.kind === "error") {
            settleOpenGatewayTools("[tool did not settle before the Gateway turn ended]");
            pushProgress("openclaw-gateway", "OpenClaw Gateway", "error", event.message);
          }
        },
      })
        : { kind: "unavailable" as const, reason: gatewayAuth.reason ?? "Gateway paired-device authentication is unavailable" };
      if (gatewayDispatch.kind === "indeterminate") {
        pushProgress("openclaw-gateway", "OpenClaw Gateway dispatch is indeterminate", "error", gatewayDispatch.reason);
        push({ kind: "error", code: "openclaw_gateway_indeterminate", message: gatewayDispatch.reason });
        push({ kind: "done", durationMs: Date.now() - startedAt, isError: true, responseMetadata });
        close();
        return;
      }
      if (gatewayDispatch.kind === "unavailable" && negotiationDegradedDiagnostic) {
        // The per-conversation negotiation degraded the turn to plain chat
        // before the Gateway dispatched anything: surface its value-free
        // diagnostic on the usual progress channel, then keep the existing
        // CLI plain-chat path below.
        pushProgress(
          "openclaw-negotiation",
          "OpenClaw tool activity unavailable",
          "notice",
          negotiationDegradedDiagnostic,
        );
        negotiationDegradedDiagnostic = null;
      }
      if (gatewayDispatch.kind === "accepted") {
        responseMetadata.runtimeIdentity = runtimeIdentityForLaunch("openclaw", negotiatedGatewayVersion, {
          ...runtimeActivityForAdapter("gateway", gatewayToolProjectionEnabled, false),
          ...(gatewayCompatibilityDiagnosticSent ? { tools: "disabled" as const } : {}),
        });
        responseMetadata.gatewaySessionId = gatewayDispatch.runId;
        pushProgress("openclaw-gateway", "OpenClaw Gateway dispatch accepted", "done", `run ${gatewayDispatch.runId}`);
        const pendingUserTurnId = crypto.randomUUID();
        const stubTitle = ownsFirstExchangeTitle
          ? chatSummaryTitle({ userText: args.promptText }) ?? defaultChatTitleForSession(conversationId)
          : defaultChatTitleForSession(conversationId);
        const stubWrite = createConversationStub({
          sessionId: conversationId,
          familiarId: args.body.familiarId,
          harness: "openclaw",
          ...(responseMetadata.inferenceRouteId
            ? { inferenceRouteId: responseMetadata.inferenceRouteId }
            : {}),
          ...(responseMetadata.model ? { model: responseMetadata.model } : {}),
          ...(responseMetadata.runtime ? { runtime: responseMetadata.runtime } : {}),
          title: stubTitle,
          ...(args.body.origin ? { origin: args.body.origin } : {}),
          modelIntent: modelIntentForSend(args.body, args.modelState),
          userTurn: {
            id: pendingUserTurnId,
            text: args.promptText,
            ...(args.attachments.length ? { attachments: args.attachments } : {}),
            ...attentionClearOperationForTurn(args.body.runId),
            ...persistedTurnControls(args.body, responseMetadata.retryModel),
          },
        }).then(async (created) => {
          // The session's first prompt landed: start its task (#6562).
          if (created) void dispatchTaskOnFirstSend(conversationId);
          if (created && ownsFirstExchangeTitle) {
            await setDefaultStubTitleAuto(conversationId, stubTitle);
          }
          return created;
        }).catch(() => {
          // A lost stub still saves the turn at stream close; don't strand the task.
          void dispatchTaskOnFirstSend(conversationId);
          return false;
        });
        const abortGateway = (toolOutcome: string) => {
          settleOpenGatewayTools(toolOutcome);
          void gatewayDispatch.abort();
        };
        const stopGateway = () => abortGateway("[tool outcome unknown after cancellation request]");
        const stopDetachedGateway = () => abortGateway("[tool did not settle before the Gateway turn ended]");
        const runHandle = registerAdmittedChatRun(
          args.admission,
          [args.body.runId, conversationId],
          stopGateway,
          { runId: args.body.runId },
        );
        let detachKillTimer: ReturnType<typeof setTimeout> | null = null;
        let detachTimeoutFired = false;
        const armDetachKill = () => {
          if (hasLiveStreamTail || runHandle.stopRequested || detachKillTimer != null) return;
          detachKillTimer = setTimeout(() => {
            detachTimeoutFired = true;
            stopDetachedGateway();
          }, CHAT_DETACH_MAX_MS);
        };
        runStreamHooks = {
          attach: () => {
            if (detachKillTimer != null) {
              clearTimeout(detachKillTimer);
              detachKillTimer = null;
            }
          },
          detach: () => {
            if (args.req.signal.aborted) armDetachKill();
          },
        };
        const onAbort = () => armDetachKill();
        args.req.signal.addEventListener("abort", onAbort, { once: true });
        if (args.req.signal.aborted) armDetachKill();
        push({ kind: "response_metadata", responseMetadata: { ...responseMetadata } });
        pushProgress("openclaw-response", "Waiting for OpenClaw Gateway response", "running");
        const gatewayResult = await gatewayDispatch.done;
        markChatRunTransportSettled(runHandle);
        settleOpenGatewayTools(
          runHandle.stopRequested
            ? "[tool outcome unknown after cancellation request]"
            : "[tool did not settle before the Gateway turn ended]",
        );
        args.req.signal.removeEventListener("abort", onAbort);
        if (detachKillTimer != null) clearTimeout(detachKillTimer);
        const durationMs = Date.now() - startedAt;
        const gatewayOutcome = resolveOpenClawGatewayOutcome(
          gatewayResult,
          runHandle.stopRequested,
          detachTimeoutFired,
        );
        const { cancelledByUser } = gatewayOutcome;
        if (cancelledByUser) displayProjection.interrupt();
        let { isError } = gatewayOutcome;
        if (!gatewayAssistantText.trim()) {
          gatewayAssistantText = gatewayOutcome.emptyText;
        }
        pushProgress(
          "openclaw-response",
          isError ? "OpenClaw Gateway response failed" : "OpenClaw Gateway response received",
          isError ? "error" : "done",
          gatewayOutcome.progressMessage,
          durationMs,
        );
        push({ kind: "session", sessionId: conversationId });
        if (!gatewayAssistantTextEmitted) push({ kind: "assistant_chunk", text: gatewayAssistantText });
        let persistedTurnId: string | undefined;
        try {
          pushProgress("save-transcript", "Saving transcript", "running");
          await recordSessionFamiliar(conversationId, args.body.familiarId);
          await stubWrite;
          const existing = await loadConversation(conversationId);
          const hadFirstTurnStub = existing ? stripConversationStubTurn(existing, pendingUserTurnId) : false;
          const isFirstExchange =
            ownsFirstExchangeTitle && (!existing || hadFirstTurnStub);
          const now = new Date().toISOString();
          const chatTitle = existing?.title ?? defaultChatTitleForSession(conversationId);
          if (!existing && ownsFirstExchangeTitle) {
            await setDefaultStubTitleAuto(conversationId, chatTitle);
          }
          const branchParentId =
            args.body.parentTurnId !== undefined ? args.body.parentTurnId : existing?.activeLeafId ?? null;
          const conv = existing ?? {
            sessionId: conversationId,
            familiarId: args.body.familiarId,
            harness: "openclaw",
            model: responseMetadata.model,
            runtime: responseMetadata.runtime,
            title: chatTitle,
            ...(args.body.origin ? { origin: args.body.origin } : {}),
            createdAt: now,
            updatedAt: now,
            turns: [],
          };
          conv.model = responseMetadata.model;
          conv.runtime = responseMetadata.runtime;
          finalizeRuntimeHandoff(conv, !isError && !cancelledByUser, args.runtimeHandoffEpoch ?? null);
          if (!isError && !cancelledByUser) {
            conv.harnessSessionId = gatewaySessionKey;
          }
          if (!isError && !cancelledByUser && responseMetadata.inferenceRouteId) {
            conv.inferenceRouteId = responseMetadata.inferenceRouteId;
            if (responseMetadata.inferenceRouteFingerprint) {
              conv.inferenceRouteFingerprint = responseMetadata.inferenceRouteFingerprint;
            }
          }
          persistSendModelIntent(
            conv,
            args.body,
            args.modelState,
            args.initialModelIntent,
          );
          const workBranch = await captureWorkBranch(cwdFromConversationRuntime(conv.runtime));
          if (workBranch) conv.branch = workBranch;
          const gatewayDisplayText = projectLegacyAssistantText(gatewayAssistantText, cancelledByUser || isError);
          const reportedPrUrl = latestPrUrlFromText(gatewayDisplayText);
          if (reportedPrUrl) conv.prUrl = reportedPrUrl;
          const assistantTurnId = crypto.randomUUID();
          const assistantCreatedAt = new Date().toISOString();
          const leadingTrimShift =
            gatewayDisplayText.length - gatewayDisplayText.trimStart().length;
          const persistedGatewayTools = toPersistedTools(
            projectLegacyToolOffsets(gatewayToolTracker.snapshot(), gatewayAssistantText),
            leadingTrimShift,
          );
          const gatewayAttention = prepareAttentionRequest({
            text: gatewayAssistantText,
            sessionId: conversationId,
            turnId: assistantTurnId,
            requestedAt: assistantCreatedAt,
            incomplete: cancelledByUser || isError,
          });
          conv.turns.push(
            {
              id: pendingUserTurnId,
              role: "user",
              text: args.promptText,
              ...(args.attachments.length ? { attachments: args.attachments } : {}),
              ...attentionClearOperationForTurn(args.body.runId),
              ...persistedTurnControls(args.body, responseMetadata.retryModel),
              createdAt: now,
              ...(branchParentId != null ? { parentId: branchParentId } : {}),
            },
            {
              id: assistantTurnId,
              role: "assistant",
              text: gatewayAttention.text.trim(),
              createdAt: assistantCreatedAt,
              durationMs,
              isError,
              parentId: pendingUserTurnId,
              responseMetadata: gatewayAttention.request
                ? { ...responseMetadata, attentionRequest: gatewayAttention.request }
                : responseMetadata,
              ...(persistedGatewayTools ? { tools: persistedGatewayTools } : {}),
              ...(cancelledByUser ? { cancelled: true } : {}),
            },
          );
          conv.activeLeafId = assistantTurnId;
          await saveConversation(conv);
          persistedTurnId = assistantTurnId;
          if (isFirstExchange && !isError) await autoNameSessionFromFirstExchange(conversationId, args.promptText);
          if (!isError) await maybeAutoRenameFromContext(conversationId, args.promptText);
          pushProgress("save-transcript", "Transcript saved", "done");
        } catch {
          isError = true;
          pushProgress("save-transcript", "Transcript save failed", "error");
          push({ kind: "error", code: "transcript_save_failed", message: "Cave could not save the transcript." });
        }
        markChatRunProjectionSettled(runHandle);
        unregisterChatRun(runHandle);
        push({
          kind: "done",
          durationMs,
          isError,
          sessionId: conversationId,
          responseMetadata,
          ...(persistedTurnId ? { persistedTurnId } : {}),
        });
        gatewayDispatch.close();
        runBuffer?.finish();
        await sleep(20);
        close();
        return;
      }
      const openclawLaunch = openClawLaunchCommand();
      const openclawEnv = openClawSpawnEnv();
      const openclawAvailability = evaluateRuntimeAvailability({
        runner: "openclaw",
        command: openclawLaunch.command,
        env: openclawEnv,
        requiredFiles: openclawLaunch.requiredFiles,
        unresolvedWindowsShim: openclawLaunch.unresolvedWindowsShim === true,
        cwd: args.cwd,
      });
      if (openclawAvailability.state !== "ready") {
        pushProgress(
          "openclaw-start",
          "OpenClaw bridge not started",
          "error",
          openclawAvailability.message,
        );
        push({
          kind: "error",
          code: openclawAvailability.code,
          message: openclawAvailability.message,
        });
        push({
          kind: "done",
          durationMs: Date.now() - startedAt,
          isError: true,
        });
        close();
        return;
      }
      let executionMode = openClawCliExecutionMode();
      let child: ReturnType<typeof spawn> | null = null;
      let stdout = "";
      let stderr = "";
      let terminal = false;
      let localRecoveryAttempted = false;
      let stopChildOnLaunch = false;
      const spawnChild = async (mode: "gateway" | "local") => {
        try {
          await args.assertLaunchFoldersUnchanged();
        } catch (error) {
          if (!(error instanceof ChatProjectLaunchError)) throw error;
          failChild(error);
          return null;
        }
        const argv = openClawAgentArgs(args.harnessPrompt, agentId, conversationId, mode, gatewaySessionKey);
        const launched = spawn(/* turbopackIgnore: true */ openclawLaunch.command, [...openclawLaunch.fixedArgs, ...argv], {
          windowsHide: true,
          cwd: args.cwd,
          stdio: ["ignore", "pipe", "pipe"],
          env: openclawEnv,
          shell: false,
        });
        if (stopChildOnLaunch) {
          try {
            launched.kill("SIGTERM");
          } catch {
            /* ignore */
          }
        }
        return launched;
      };
      const killChild = () => {
        stopChildOnLaunch = true;
        try {
          child?.kill("SIGTERM");
        } catch {
          /* ignore */
        }
      };
      // Deliberate Stop arrives via /api/chat/stop (which kills through this
      // registration); a bare transport abort means the client vanished — let
      // the turn finish server-side so resync recovers the full reply, bounded
      // by the detach cap in case nothing ever comes back for it.
      const runHandle = registerAdmittedChatRun(
        args.admission,
        [args.body.runId, conversationId],
        killChild,
        { runId: args.body.runId },
      );
      let detachKillTimer: ReturnType<typeof setTimeout> | null = null;
      const armDetachKill = () => {
        if (hasLiveStreamTail || runHandle.stopRequested || detachKillTimer != null) return;
        detachKillTimer = setTimeout(killChild, CHAT_DETACH_MAX_MS);
      };
      // Re-attach (GET /api/chat/stream) cancels the pending kill; the last
      // tail dropping re-arms it — but only once the ORIGINAL request is
      // gone, so a resume tail closing can't kill a still-attached turn.
      runStreamHooks = {
        attach: () => {
          if (detachKillTimer != null) {
            clearTimeout(detachKillTimer);
            detachKillTimer = null;
          }
        },
        detach: () => {
          if (args.req.signal.aborted) armDetachKill();
        },
      };
      const onAbort = () => armDetachKill();
      args.req.signal.addEventListener("abort", onAbort, { once: true });
      if (args.req.signal.aborted) armDetachKill();
      responseMetadata.runtimeIdentity = runtimeIdentityForLaunch("openclaw", null, runtimeActivityForAdapter("cli", false, false));
      push({ kind: "response_metadata", responseMetadata: { ...responseMetadata } });

      // First-turn visibility (cave-0g2x): the OpenClaw path knows its
      // conversation id up front, so persist the stub (and the default title)
      // as soon as the bridge is running — the sessions list can surface the
      // chat during its entire first turn. Best-effort; a no-op for resumed
      // chats. The close handler strips the stub turn and re-appends the
      // authoritative one under the same id.
      const pendingUserTurnId = crypto.randomUUID();
      const stubTitle = ownsFirstExchangeTitle
        ? chatSummaryTitle({ userText: args.promptText }) ?? defaultChatTitleForSession(conversationId)
        : defaultChatTitleForSession(conversationId);
      const stubWrite = createConversationStub({
        sessionId: conversationId,
        familiarId: args.body.familiarId,
        harness: "openclaw",
        ...(responseMetadata.inferenceRouteId
          ? { inferenceRouteId: responseMetadata.inferenceRouteId }
          : {}),
        ...(responseMetadata.model ? { model: responseMetadata.model } : {}),
        ...(responseMetadata.runtime ? { runtime: responseMetadata.runtime } : {}),
        title: stubTitle,
        ...(args.body.origin ? { origin: args.body.origin } : {}),
        modelIntent: modelIntentForSend(args.body, args.modelState),
        userTurn: {
          id: pendingUserTurnId,
          text: args.promptText,
          ...(args.attachments.length ? { attachments: args.attachments } : {}),
          ...attentionClearOperationForTurn(args.body.runId),
          ...persistedTurnControls(args.body, responseMetadata.retryModel),
        },
      }).then(async (created) => {
        // The session's first prompt landed: start its task (#6562).
        if (created) void dispatchTaskOnFirstSend(conversationId);
        if (created && ownsFirstExchangeTitle) {
          await setDefaultStubTitleAuto(conversationId, stubTitle);
        }
        return created;
      }).catch(() => {
        // A lost stub still saves the turn at stream close; don't strand the task.
        void dispatchTaskOnFirstSend(conversationId);
        return false;
      });

      const failChild = (err: NodeJS.ErrnoException | ChatProjectLaunchError) => {
        if (terminal) return;
        terminal = true;
        markChatRunTransportSettled(runHandle);
        const failure = err instanceof ChatProjectLaunchError
          ? { code: err.code, message: err.message }
          : localRuntimeLaunchError("openclaw", err.code);
        pushProgress("openclaw-response", "OpenClaw bridge failed", "error", failure.message);
        push({ kind: "error", code: failure.code, message: failure.message });
        push({
          kind: "done",
          durationMs: Date.now() - startedAt,
          isError: true,
          responseMetadata,
        });
        args.req.signal.removeEventListener("abort", onAbort);
        if (detachKillTimer != null) clearTimeout(detachKillTimer);
        markChatRunProjectionSettled(runHandle);
        unregisterChatRun(runHandle);
        runBuffer?.finish();
        close();
      };
      const attachChild = (launchedChild: ReturnType<typeof spawn>) => {
        launchedChild.stdout?.on("data", (data: Buffer) => {
          stdout += data.toString("utf8");
        });
        launchedChild.stderr?.on("data", (data: Buffer) => {
          stderr += stripAnsi(data.toString("utf8"));
        });
        launchedChild.on("error", failChild);
        launchedChild.on("close", (code) => {
          void finalizeChild(code);
        });
      };
      async function finalizeChild(code: number | null) {
        if (terminal) return;
        const cancelledByUser = runHandle.stopRequested;
        if (cancelledByUser) displayProjection.interrupt();
        if (
          !cancelledByUser &&
          executionMode === "gateway" &&
          !localRecoveryAttempted &&
          code !== 0 &&
          !stdout.trim() &&
          isOpenClawGatewayCredentialFailure(stderr)
        ) {
          // The CLI proved it never owned a Gateway turn: its own credential
          // gate rejected the connection before assistant output. Keep valid
          // paired/remote Gateway routing on the first attempt, then recover
          // a local-only installation with one embedded retry.
          localRecoveryAttempted = true;
          executionMode = "local";
          stdout = "";
          stderr = "";
          pushProgress(
            "openclaw-local-retry",
            "Gateway CLI is unavailable; retrying embedded local OpenClaw",
            "running",
          );
          child = await spawnChild(executionMode);
          if (!child) return;
          attachChild(child);
          pushProgress("openclaw-local-retry", "Embedded local OpenClaw started", "done");
          return;
        }
        terminal = true;
        markChatRunTransportSettled(runHandle);
        args.req.signal.removeEventListener("abort", onAbort);
        if (detachKillTimer != null) clearTimeout(detachKillTimer);
        const durationMs = Date.now() - startedAt;
        // Identity stays cave-owned: the gateway's internal session id is
        // surfaced as diagnostics only, never adopted as the conversation
        // key (adopting it forked the chat whenever the id rotated).
        const sessionId: string = conversationId;
        let gatewaySessionId: string | null = null;
        let assistantText = "";
        let isError = code !== 0;

        pushProgress(
          "openclaw-response",
          code === 0 ? "OpenClaw response received" : "OpenClaw bridge exited with an issue",
          code === 0 ? "done" : "error",
          code == null ? undefined : `exit ${code}`,
          durationMs,
        );

        // User cancel (CHAT-D5-02): a deliberate Stop (/api/chat/stop)
        // SIGTERMs the bridge, so stdout is usually empty or truncated JSON.
        // Persist an honest cancelled marker — never raw truncated output or
        // the fabricated "returned no text" error diagnostic. A bare transport
        // abort is NOT a cancel: the turn ran to completion above and persists
        // as a normal reply the client recovers on resync.
        if (cancelledByUser) {
          assistantText = "(cancelled)";
          isError = false;
        } else if (stdout.trim()) {
          try {
            const parsed = JSON.parse(stdout.trim()) as OpenClawAgentJson;
            if (!hasValidOpenClawPayloadEnvelope(parsed)) throw new Error("invalid OpenClaw payload envelope");
            gatewaySessionId = extractOpenClawSessionId(parsed);
            if (gatewaySessionId) responseMetadata.gatewaySessionId = gatewaySessionId;
            assistantText = extractOpenClawText(parsed);
            isError = isError || parsed.status === "error";
          } catch {
            // Never persist raw bridge output: it can contain prompts, paths,
            // or secrets. Keep the fixed diagnostic, then fall through to the
            // normal close/finalization path.
            isError = true;
            assistantText = "The OpenClaw bridge emitted an invalid response.";
            pushProgress(
              "openclaw-protocol",
              "OpenClaw response was malformed",
              "error",
              "The bridge emitted an invalid response.",
            );
          }
        }
        if (gatewaySessionId) {
          pushProgress(
            "openclaw-session",
            "Gateway session",
            "done",
            `key ${gatewaySessionKey} · id ${gatewaySessionId}`,
          );
        }

        if (!cancelledByUser && !assistantText.trim()) {
          // Stderr is unclassified process output, not a provider-designated
          // display unit. Retain only its presence in the user-facing failure.
          const diagnosticHint = stderr.trim()
            ? "Runtime diagnostic output was withheld to protect local data. "
            : "";
          assistantText = `_The "openclaw" agent bridge returned no text._\n\n${diagnosticHint}Try \`/doctor\` for diagnostics.`;
          isError = true;
        }

        if (sessionId) push({ kind: "session", sessionId });
        push({ kind: "assistant_chunk", text: assistantText });

        let persistedTurnId: string | undefined;
        if (sessionId) {
          try {
            pushProgress("save-transcript", "Saving transcript", "running");
            await recordSessionFamiliar(sessionId, args.body.familiarId);
            // Settle the spawn-time stub write first so it can never race (and
            // clobber) the authoritative transcript saved below.
            await stubWrite;
            const isFirstExchange = await withConversationLock(sessionId, async () => {
              const existing = await loadConversation(sessionId);
              // First-turn visibility (cave-0g2x): drop the spawn-time stub turn
              // so the authoritative user turn below re-lands under the same id.
              const hadFirstTurnStub = existing
                ? stripConversationStubTurn(existing, pendingUserTurnId)
                : false;
              const firstExchange =
                ownsFirstExchangeTitle && (!existing || hadFirstTurnStub);
              const now = new Date().toISOString();
              const userTurnId = pendingUserTurnId;
              const assistantTurnId = crypto.randomUUID();
              const chatTitle = existing?.title ?? defaultChatTitleForSession(sessionId);
              if (!existing && ownsFirstExchangeTitle) {
                await setDefaultStubTitleAuto(sessionId, chatTitle);
              }
              const branchParentId =
                args.body.parentTurnId !== undefined
                  ? args.body.parentTurnId
                  : existing?.activeLeafId ?? null;
              const conv = existing ?? {
                sessionId,
                familiarId: args.body.familiarId,
                harness: "openclaw",
                model: responseMetadata.model,
                runtime: responseMetadata.runtime,
                title: chatTitle,
                ...(args.body.origin ? { origin: args.body.origin } : {}),
                createdAt: now,
                updatedAt: now,
                turns: [],
              };
              conv.model = responseMetadata.model;
              conv.runtime = responseMetadata.runtime;
              finalizeRuntimeHandoff(conv, !isError && !cancelledByUser, args.runtimeHandoffEpoch ?? null);
              if (!isError && !cancelledByUser) {
                conv.harnessSessionId = gatewaySessionKey;
              }
              if (!isError && !cancelledByUser && responseMetadata.inferenceRouteId) {
                conv.inferenceRouteId = responseMetadata.inferenceRouteId;
                if (responseMetadata.inferenceRouteFingerprint) {
                  conv.inferenceRouteFingerprint = responseMetadata.inferenceRouteFingerprint;
                }
              }
              persistSendModelIntent(
                conv,
                args.body,
                args.modelState,
                args.initialModelIntent,
              );
              const workBranch = await captureWorkBranch(cwdFromConversationRuntime(conv.runtime));
              if (workBranch) conv.branch = workBranch;
              const reportedPrUrl = latestPrUrlFromText(projectLegacyAssistantText(assistantText, cancelledByUser || isError));
              if (reportedPrUrl) conv.prUrl = reportedPrUrl;
              const assistantCreatedAt = new Date().toISOString();
              const nativeAttention = prepareAttentionRequest({
                text: assistantText,
                sessionId,
                turnId: assistantTurnId,
                requestedAt: assistantCreatedAt,
                incomplete: cancelledByUser || isError,
              });
              conv.turns.push(
                {
                  id: userTurnId,
                  role: "user",
                  text: args.promptText,
                  ...(args.attachments.length ? { attachments: args.attachments } : {}),
                  ...attentionClearOperationForTurn(args.body.runId),
                  ...persistedTurnControls(args.body, responseMetadata.retryModel),
                  createdAt: now,
                  ...(branchParentId != null ? { parentId: branchParentId } : {}),
                },
                {
                  id: assistantTurnId,
                  role: "assistant",
                  text: nativeAttention.text.trim(),
                  createdAt: assistantCreatedAt,
                  durationMs,
                  isError,
                  parentId: userTurnId,
                  responseMetadata: nativeAttention.request
                    ? { ...responseMetadata, attentionRequest: nativeAttention.request }
                    : responseMetadata,
                  ...(cancelledByUser ? { cancelled: true } : {}),
                },
              );
              conv.activeLeafId = assistantTurnId;
              await saveConversation(conv);
              persistedTurnId = assistantTurnId;
              return firstExchange;
            });
            if (isFirstExchange && !isError) {
              await autoNameSessionFromFirstExchange(sessionId, args.promptText);
            }
            if (!isError) await maybeAutoRenameFromContext(sessionId, args.promptText);
            pushProgress("save-transcript", "Transcript saved", "done");
          } catch {
            isError = true;
            pushProgress("save-transcript", "Transcript save failed", "error");
            push({ kind: "error", code: "transcript_save_failed", message: "Cave could not save the transcript." });
          }
        }

        markChatRunProjectionSettled(runHandle);
        unregisterChatRun(runHandle);
        push({
          kind: "done",
          durationMs,
          isError,
          sessionId: sessionId ?? undefined,
          responseMetadata,
          ...(persistedTurnId ? { persistedTurnId } : {}),
        });
        runBuffer?.finish();
        await sleep(20);
        close();
      }
      pushProgress("openclaw-start", "Starting OpenClaw bridge", "running", args.cwd);
      child = await spawnChild(executionMode);
      if (!child) return;
      attachChild(child);
      pushProgress("openclaw-start", "OpenClaw bridge started", "done");
      pushProgress("openclaw-response", "Waiting for OpenClaw response", "running");
    }),
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  });
}

