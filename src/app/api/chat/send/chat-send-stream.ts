import { projectProgressDetails } from "@/lib/server/chat-display-projection";
import { ReasoningBlockTracker } from "@/lib/server/chat-reasoning-projection";
import { codexNeedsLogin } from "@/lib/server/codex-login-status";
import { randomUUID } from "node:crypto";
import type { ToolObservationContext } from "@/lib/server/chat-activity-projection";
import { type ChatRuntimeActivity } from "@/lib/chat-runtime-activity";
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { chatSummaryTitle,defaultChatTitleForSession } from "@/lib/cave-chat-titles";

import { AssistantFilter } from "@/lib/chat-assistant-filter";
import {
ToolCallTracker,
} from "@/lib/chat-tool-events";
import { parseHarnessAuthFailure,parseHarnessUsageLimit } from "@/lib/harness-failure";
import { healBuiltinShadowedManifest,type BuiltinAdapterConflict } from "@/lib/server/adapter-conflict-heal";
import {
CopilotMessageTranscript,
CopilotTextAssembler
} from "@/lib/copilot-stream";
import {
agyFailureMessage,type AgyFailureKind
} from "@/lib/agy-chat";
import { modelReplacementMessage } from "@/lib/chat-model-replacement";
import {
quarantineGrokSchema
} from "@/lib/grok-compatibility";
import { codexAdapterFailureAvailability,probeCodexRuntimeAvailability } from "@/lib/codex-runtime-availability";
import {
isCodexFamilyHarness
} from "@/lib/local-codex";
import {
classifyRuntimeProcessFailure,
type RuntimeProcessFailureReason,RUNTIME_AVAILABILITY_ERROR_CODES,runtimeLaunchDiagnostics,
runtimeProcessFailure,
type RuntimeAvailability
} from "@/lib/runtime-availability";
import { quarantineOpenCodeSchema } from "@/lib/opencode-compatibility";
import { redactedEventFingerprint } from "@/lib/runtime-compatibility";
import { claudeCompatibilityDiagnostic } from "@/lib/server/claude-runtime-compatibility";
import { familiarContractNotice } from "@/lib/server/familiar-contract-context";
import {
markChatRunTransportSettled,addChatRunKeys,
type ChatRunHandle
} from "@/lib/server/chat-stop-registry";
import { openRunBuffer,type RunBufferHandle } from "@/lib/server/chat-stream-buffer";
import {
prepareClaudeWriteScopeFile
} from "@/lib/claude-write-scope";


import { runtimeDisplayLabel } from "@/lib/harness-adapters";
import { refusalCopy, refusalMessage } from "@/lib/chat-refusal";
import { codexReportedRefusal,turnRefusal,type ReportedRefusal } from "@/lib/server/classify-refusal";
import {
  type ChatTurn,
  createConversationStub,
} from "@/lib/cave-conversations";
import { dispatchTaskOnFirstSend } from "@/lib/server/task-first-send";
import { buildResumeRetryPrompt } from "@/lib/chat-history-fallback";
import {
createBoundarySentinel
} from "@/lib/chat-boundary-sentinel";
import type { TurnUsage } from "@/lib/usage-format";
import type { ChatResponseMetadata } from "@/lib/chat-response-metadata";
import { claudeFastTracker } from "@/lib/claude-fast-mode";

import { LegacyReasoningStreamProjection } from "@/lib/server/legacy-reasoning-projection";
import type { StreamEvent } from "@/lib/stream-events";

import {
getSharedCodexAppServerPool,type CodexAppServerWorker
} from "@/lib/server/codex-app-server-pool";
import { distrustCodexVersion } from "@/lib/server/codex-version-check";
import {
getSharedHarnessWorkerPool,type WarmHarnessWorker
} from "@/lib/server/harness-worker-pool";
import {
modelIntentForSend,persistedTurnControls
} from "./chat-send-models";
import { chatSse,startChatSseHeartbeat } from "./chat-send-sse";
import {
shouldRetryBlankCopilotResume
} from "./chat-send-runtime";

import {
  attentionClearOperationForTurn,
  CHAT_DETACH_MAX_MS,
  registerAdmittedChatRun,
  setDefaultStubTitleAuto,
  startAdmittedChatStream,
  type ChatRunAdmission,
} from "./chat-send-helpers";
import { createChatSendLineParser } from "./chat-send-line-parsers";
import { createChatSendAttemptRunner } from "./chat-send-attempt";
import { finalizeChatSendTurn } from "./chat-send-post-turn";
import type { ChatSendAdmittedContext } from "./chat-send-admission";
import type { ChatSendArgvPlan } from "./chat-send-argv";

/** Failures only a runtime that ran can report, unlike one that never started. */
const STARTED_THEN_STOPPED: ReadonlySet<string> = new Set([
  "harness_auth_required",
  RUNTIME_AVAILABILITY_ERROR_CODES.timed_out,
  RUNTIME_AVAILABILITY_ERROR_CODES.process_failed,
]);

export interface ChatSendStreamContext {
  req: Request;
  admission: ChatRunAdmission;
  admitted: ChatSendAdmittedContext;
  argvPlan: ChatSendArgvPlan;
  claudeScopedWrite: boolean;
  boundarySentinel: ReturnType<typeof createBoundarySentinel> | null;
  launchActivity: ChatRuntimeActivity;
  responseMetadata: ChatResponseMetadata;
  attachmentFilePaths: Map<number, string>;
  familiarContract: { block: string | null; loaded: string[]; clamped: string[] };
  harnessPrompt: string;
  flowDiscussionReplay: { prompt: string } | null;
  selectedModel: string | null;
  forwardModel: string | null;
  hermesLaunchModel: string | null;
  openCodeLaunchModel: string | null;
  codexDirectLaunchModel: string | null;
  claudeWriteScopeSupported: boolean;
  writeScopeFile: ReturnType<typeof prepareClaudeWriteScopeFile> | undefined;
  warmCovenStreamEligible: boolean | null;
  warmCodexAppServerEligible: boolean;
  forwardPermission: string | null;
  grantDirs: string[];
  forwardAddDirs: string[];
  runtimeAccessFingerprint: string;
}

export function createChatSendStreamResponse(ctx: ChatSendStreamContext): Response {
  const { req, admission, admitted, argvPlan } = ctx;
  const {
    body,
    promptText,
    existingConversation,
    persistedAttachments,
    config,
    binding,
    runtimeHandoff,
    ownsFirstExchangeTitle,
    sshRuntime,
    hermesDirect,
    openCodeDirect,
    grokDirect,
    agyDirect,
    hermesApi,
    copilotStream,
    codexDirectLaunch,
    codexLaunchAvailability,
    codexRouting,
    codexDirect,
    codexSchema,
    localRuntimePlan,
    openCodeCompatibility,
    claudeCompatibility,
    resolvedFamiliarWorkspace,
    untaggedChat,
    cwd,
    grokCompatibility,
    permissionForwardingEnabled,
    desiredModel,
    modelState,
    inferencePlan,
    wrappedCodexKey,
    directCodexKey,
    localCodexKey,
    localClaudeKey,
    localCodexConfigArgs,
    grokForwardModel,
    grokLaunchModel,
    forwardSpeed,
    forwardFastMode,
    forwardCodexSpeed,
    forwardReasoning,
    appliedModelControlValues,
    hermesReasoningEffort,
    hermesVerbosity,
    omittedGrantCount,
    refusalContext,
    assertLaunchFoldersUnchanged,
    grantedProjectRoots,
  } = admitted;
  // Preserve the actual `coven adapter list --json` preflight result for a
  // later silent-exit record. A direct Codex probe is not adapter evidence.
  let codexFallbackAdapterAvailability: RuntimeAvailability | null = null;
  const {
    claudeScopedWrite,
    boundarySentinel,
    launchActivity,
    responseMetadata,
    attachmentFilePaths,
    familiarContract,
    harnessPrompt,
    flowDiscussionReplay,
    selectedModel,
    forwardModel,
    hermesLaunchModel,
    openCodeLaunchModel,
    codexDirectLaunchModel,
    claudeWriteScopeSupported,
    writeScopeFile,
    warmCovenStreamEligible,
    warmCodexAppServerEligible,
    forwardPermission,
    grantDirs,
    forwardAddDirs,
    runtimeAccessFingerprint,
  } = ctx;
  const {
    grokSandboxProfile,
    buildArgs,
    resumeTarget,
    runtimeAccessRefreshNeeded,
    runtimeAccessRetry,
    inferenceRouteRefreshNeeded,
    inferenceRouteRetry,
    grokFreshSessionForSandbox,
    openCodeUnrecordedResume,
    openCodeFreshSessionForCompatibility,
    openCodeSessionUnavailable,
    openCodeCompatibilityRetry,
    freshNativeSessionRequired,
    args,
    RESUME_ERR_RE,
  } = argvPlan;
  let runHandle!: ChatRunHandle;
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => startAdmittedChatStream(admission, async () => {
      try {
      // A failed creation retires its own files; runAttempt then refuses the launch.
      await writeScopeFile?.create().catch((error: NodeJS.ErrnoException) => {
        console.warn("Could not create an owned runtime scope file:", error.code ?? "unknown error");
      });
      let closed = false;
      const displayProjection = new LegacyReasoningStreamProjection();
      const push = (incoming: StreamEvent) => {
        for (const e of displayProjection.project(incoming)) {
          // Tee EVERY event through the per-run ring first (cave-h40l): the
          // buffer is what makes a dropped client resumable, so it must see
          // events even after the original transport closed. The returned seq
          // rides the SSE `id:` so live clients always hold a resume cursor.
          const seq = runBuffer?.record(e);
          if (closed || req.signal.aborted) continue;
          try {
            controller.enqueue(chatSse(e, seq));
          } catch (error) {
            closed = true;
            if (!req.signal.aborted) console.warn("Failed to enqueue chat stream event", error);
          }
        }
      };
      let runBuffer: RunBufferHandle | null = null;
      // Compatibility notices are deliberately value-free and must survive
      // transcript reloads; the live SSE buffer alone expires after two
      // minutes. Keep only this narrowly-scoped subset of progress rows.
      const persistedCompatibilityDiagnostics: NonNullable<ChatTurn["progress"]> = [];
      let lastPublishedRuntimeIdentity = "";
      const publishRuntimeIdentity = () => {
        const identity = JSON.stringify(responseMetadata.runtimeIdentity);
        if (identity === lastPublishedRuntimeIdentity) return;
        lastPublishedRuntimeIdentity = identity;
        push({ kind: "response_metadata", responseMetadata: { ...responseMetadata } });
      };
      const updateActivityAvailability = (patch: Partial<Pick<ChatRuntimeActivity, "tools" | "reasoning">>) => {
        const identity = responseMetadata.runtimeIdentity;
        if (!identity?.activity) return;
        responseMetadata.runtimeIdentity = { ...identity, activity: { ...identity.activity, ...patch } };
        publishRuntimeIdentity();
      };
      const pushProgress = (
        id: string,
        label: string,
        status: "running" | "done" | "notice" | "error",
        detail?: string,
        durationMs?: number,
      ) => {
        const projected = projectProgressDetails({ id, label, detail });
        if (
          (id === "opencode-compatibility" || id === "grok-compatibility") ||
          id === "codex-compatibility" ||
          // Identity loading must survive a transcript reload for the same
          // reason the compatibility rows do: the question it answers ("what
          // context did this familiar actually have?") is usually asked later,
          // from a reloaded or exported transcript, long after the live SSE
          // buffer has expired. It carries file names only, never contents.
          id === "familiar-contract" ||
          id === "runtime-process" ||
          id === "runtime-launch-diagnostics" ||
          id === "runtime-grants" ||
          id === "model-replaced" ||
          id === "runtime-write-denied" ||
          // Why a run ended early, and what it used outside the chat's
          // folders, still matter after a reload (#7104).
          id === "harness-stopped" ||
          id === "boundary-sentinel" ||
          id === "boundary-private" ||
          id === "runtime-write-scope" ||
          id === "runtime-write-scope-read-only"
        ) {
          persistedCompatibilityDiagnostics.push({
            ...projected,
            status,
            createdAt: new Date().toISOString(),
            ...(durationMs != null ? { durationMs } : {}),
          });
        }
        push({
          kind: "progress",
          ...projected,
          status,
          ...(durationMs != null ? { durationMs } : {}),
        });
      };
      const heartbeat = startChatSseHeartbeat(controller, () => closed || req.signal.aborted);
      const close = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          /* already */
        }
      };

      push({ kind: "user", text: promptText });
      const replacement = modelReplacementMessage(modelState);
      if (replacement) pushProgress("model-replaced", "Model changed", "notice", replacement);
      if (omittedGrantCount > 0) {
        pushProgress(
          "runtime-grants",
          "Unavailable project grants skipped",
          "notice",
          `${omittedGrantCount} registered project ${omittedGrantCount === 1 ? "directory was" : "directories were"} unavailable on this host.`,
        );
      }
      if (writeScopeFile?.excludedMcpServers.length) {
        pushProgress(
          "runtime-mcp-servers-excluded",
          "MCP servers left out",
          "notice",
          `Left out of this turn: ${writeScopeFile.excludedMcpServers.join(", ")}. They use a folder this familiar can write to, and MCP servers can't open those folders while Claude has write access. To use them, move what they reference out of that folder or narrow its access.`,
        );
      }
      // Report what identity context this turn actually loaded. A familiar
      // asked "what is in your SOUL.md" should be answerable from the run's own
      // record rather than from the familiar's introspection, which is exactly
      // what was missing when this injection was specified.
      if (!body.sessionId && body.origin !== "enhance" && body.familiarId) {
        const notice = familiarContractNotice(familiarContract);
        pushProgress("familiar-contract", notice.label, "notice", notice.detail);
      }
      if (hermesDirect && !hermesApi) {
        // Do not fabricate tool bubbles from the CLI's presentation layer.
        // This gives the operator an actionable, privacy-safe degradation
        // notice while preserving normal CLI chat output.
        //
        // `notice`, not `error`: nothing failed here. The turn runs normally
        // and only its tool bubbles are missing, which is exactly what every
        // peer runtime's "continuing without tool activity" row reports
        // (claude-runtime-compatibility, opencode-compatibility,
        // grok-compatibility, codex-compatibility, copilot-protocol-*). Hermes
        // was the lone one styled as a failure, so every CLI-mode Hermes turn
        // opened with a red row and a "1 issue" count against a healthy run.
        pushProgress(
          "hermes-tool-activity",
          "Hermes tool activity unavailable; chat text will continue without tool bubbles",
          "notice",
          "Configure valid HERMES_API_URL and HERMES_API_KEY values for the versioned structured event transport.",
        );
      }
      if (grokFreshSessionForSandbox) {
        pushProgress(
          "grok-sandbox-restart",
          "Access mode changed; starting a fresh Grok session with recent context",
          "done",
        );
      }
      if (runtimeAccessRefreshNeeded) {
        pushProgress(
          "runtime-access-refresh",
          "Filesystem access refreshed",
          "done",
          runtimeAccessRetry?.replayedHistory
            ? "Started a fresh harness session with the current grants and recent context."
            : "Started a fresh harness session with the current grants.",
        );
      }
      if (inferenceRouteRefreshNeeded) {
        pushProgress(
          "inference-route-refresh",
          "Model connection refreshed",
          "done",
          inferenceRouteRetry?.replayedHistory
            ? "Started a fresh harness session with the selected connection and recent context."
            : "Started a fresh harness session with the selected connection.",
        );
      }

      // Track the native attempt independently of body.sessionId, which stays
      // Cave's stable identity. In particular, a seeded discussion must accept
      // the first native announcement rather than persisting its Cave UUID.
      // A resumed chat can already have a display or harness session ID.
      // Only this launch's Coven init frame identifies its ledger record.
      let replyLaunchId: string | null | undefined;
      let sessionId: string | null = freshNativeSessionRequired ? null : resumeTarget;
      // Grok's end frame still carries the native session id, which
      // may change when an access-mode switch starts a fresh native session.
      // Keep it separately so the next Grok turn resumes the actual CLI
      // session rather than Cave's conversation id.
      let grokSessionId: string | null = null;
      // OpenCode's native session is distinct from Cave's stable conversation
      // ID on resumed turns. Always retain the latest event-provided native ID
      // for the next CLI resume, while only announcing the stable Cave ID.
      let openCodeSessionId: string | null = null;
      // AGY's native conversation id, from its first `init` (or `result`)
      // event. Retained for the next `--conversation`, including after a
      // stopped turn, which AGY still saves.
      let agyConversationId: string | null = null;
      // AGY's `result.usage` is cumulative for the whole conversation on a
      // resumed turn; per-step usage is not. Sum the steps for this turn.
      let agyTurnUsage: TurnUsage | undefined;
      let agyFailure: AgyFailureKind | null = null;
      // What AGY refused, read from its refused calls (#7104). A deny rule
      // (Explore) never reaches `denied_actions`, so the calls are the record.
      const agyRefusedCalls: ReportedRefusal[] = [];
      // AGY reports DONE, with no output, for calls a refusal in the same
      // batch cut short. Such a call counts as done once AGY takes its next
      // step; a turn the refusal ended leaves it unconfirmed.
      let agyQuietEnds: string[] = [];
      // AGY ends a headless turn when it refuses a tool call, often with no
      // reply. The empty-reply copy then names the refusal, not setup.
      let agyRefusalTitle: string | null = null;
      // Calls Codex's sandbox (#6824) or OpenCode's own permissions refused
      // this turn (#7104), shown once at its end.
      const runtimeRefusedCalls: ReportedRefusal[] = [];
      const noteCodexRefusal = (tool: { name: string; input?: unknown; output?: string; isError: boolean; outcome?: string }) => {
        const refused = codexReportedRefusal(tool, { fullAccess: body.permissionMode !== "read" });
        if (refused) runtimeRefusedCalls.push(refused);
      };
      let agyProcessFailed = false;
      let agyUnknownEventNoticeSent = false;
      // Codex's native thread id (from `thread.started`) is likewise retained
      // separately from Cave's stable conversation id on the direct path.
      let codexSessionId: string | null = null;
      // Unknown direct-protocol events are counted during the stream and
      // surfaced once per turn as a shape-only diagnostic — never payloads.
      let codexUnknownEventCount = 0;
      const codexUnknownEventFingerprints = new Set<string>();
      // Responses API ids rotate per turn like other harness session ids, but
      // Cave's `sessionId` remains the stable conversation identity. Preserve
      // the latest response id separately so follow-ups send
      // `previous_response_id` instead of accidentally resuming from Cave's
      // UUID.
      let hermesResponseId: string | null = null;
      // A conversation created by Hermes CLI has a CLI-native session id here,
      // not a Responses id. If the API rejects it, the shared resume fallback
      // replays saved context into one fresh Responses turn instead.
      let hermesPreviousResponseId = freshNativeSessionRequired
        ? null
        : existingConversation?.harnessSessionId ?? null;
      // Legacy/failed conversations may not have a usable Responses id. A
      // fresh API request must receive saved context rather than silently
      // answering only the newest prompt.
      const hermesNeedsContextReplay = Boolean(
        hermesApi && body.sessionId && !hermesPreviousResponseId,
      );
      // First-turn visibility (cave-0g2x): the id of the in-flight user turn,
      // minted up front so the announce-time stub conversation and the
      // end-of-stream authoritative save agree on the turn's identity.
      const pendingUserTurnId = crypto.randomUUID();
      // The pending stub write; the end-of-stream save awaits it so a
      // late-settling stub can never clobber the authoritative transcript.
      let stubWrite: Promise<unknown> | null = null;
      // The AssistantFilter's suppressions all key on codex/claude output
      // shapes (marker lines, startup banners, exec echoes). External manifest
      // adapters (copilot, opencode, hermes, …) pipe the CLI's raw stdout with
      // none of those shapes — the phase gate ate whole replies ("completed
      // but produced no output") and the banner heuristic ate bare-number
      // answers — so their text passes through verbatim.
      const rawStdoutHarness =
        !isCodexFamilyHarness(binding.harness) && binding.harness !== "claude";
      let assistantFilter = new AssistantFilter({ passthrough: rawStdoutHarness });
      let assistantText = "";
      let jsonBuf = "";
      let stdoutDecoder = new StringDecoder("utf8");
      // A protocol frame is control-plane data, not assistant text. Bound an
      // unterminated/malformed OpenCode JSONL frame so a client regression or
      // a tool dumping one huge value cannot retain unbounded route memory.
      const MAX_OPENCODE_JSONL_FRAME_BYTES = 256 * 1024;
      let claudeWriteDenied = false;
      // How a turn that asked for Claude's Fast really ran (#7104).
      const fastTracker = forwardFastMode ? claudeFastTracker() : null;
      let claudeScopeRefused = false;
      let claudeScopeStderr = "";
      let result: {
        duration_ms?: number;
        is_error?: boolean;
        usage?: TurnUsage;
        costUsd?: number;
      } = {};
      // Launch-integrity flag (#3856): set when the pre-spawn availability
      // gate or the post-spawn error handler proves the harness never
      // actually ran. Downstream it suppresses the empty-output diagnostic
      // (a never-launched CLI must not be diagnosed as "installed but not
      // authenticated") and skips persisting a fabricated assistant turn.
      let launchFailure: { code: string; message: string; fix?: "update-coven" } | null = null;
      // A Coven-backed child can exit non-zero before it writes even one
      // stream frame. Defer classifying that condition until all buffered
      // stdout has passed through the more-specific adapter failure parser.
      let covenBackedProcessFailed = false;
      let covenBackedExitCode: number | null = null;
      // Coven is the outer launch vehicle. Its cleanup can fail after the
      // adapter has already supplied a successful structured result; that
      // completed assistant response remains authoritative for this attempt.
      let covenCompletedSuccessfulResult = false;
      // Grok Build is launched directly. It can exit non-zero without emitting
      // stdout or stderr, so retain how it ended until buffered stream text
      // has been fully decoded.
      let grokProcessFailed: { exitCode: number | null; emittedDiagnostic: boolean; reason: RuntimeProcessFailureReason } | null = null;
      // Coven can send adapter startup failures through stdout, where Codex's
      // transcript filter intentionally suppresses pre-assistant noise. Keep
      // only the classified, fixed remediation so those failures cannot fall
      // through to the generic empty-output/authentication diagnostic.
      let codexAdapterFailure: ReturnType<typeof codexAdapterFailureAvailability> = null;
      const captureCodexAdapterFailure = (text: string) => {
        if (!isCodexFamilyHarness(binding.harness) || codexAdapterFailure) return;
        codexAdapterFailure = codexAdapterFailureAvailability(text);
      };
      // Tracks open tool calls from both hook lines and stream-json
      // envelopes: per-name FIFO queues give concurrent same-name calls
      // distinct ids, and hook/envelope events describing the same call are
      // deduped onto one id (hook events win — they carry real durations).
      let toolAttempt = 0;
      const observationRunId = randomUUID();
      let displaySequence = 0;
      const toolObservationContext = (): ToolObservationContext => ({
        runId: observationRunId,
        nextSequence: () => displaySequence++,
        harness: binding.harness,
        version: responseMetadata.runtimeIdentity?.version ?? null,
        protocol: codexSchema?.id
          ?? (claudeCompatibility?.kind === "compatible" && !claudeCompatibility.stale ? claudeCompatibility.profile.id : null)
          ?? copilotStream?.protocol.id
          ?? grokCompatibility?.schema?.id
          ?? (agyDirect ? "agy-stream-json-1.5" : null)
          ?? openCodeCompatibility?.schema?.id
          ?? (hermesApi ? "hermes-responses-v1" : null),
      });
      let toolTracker = new ToolCallTracker(Date.now, "", toolObservationContext);
      let reasoningTracker = new ReasoningBlockTracker(toolObservationContext, toolTracker.attemptId);
      const priorAttemptReasoning: ReturnType<ReasoningBlockTracker["snapshot"]> = [];
      const observeReasoning = (event: { id: string; phase: "running" | "complete" | "unavailable"; text?: string; unavailableReason?: "provider-withheld" }) => {
        const block = reasoningTracker.observe(event.id, event.phase, event.text, "provider-summary", "runtime-report", event.unavailableReason, assistantText.length);
        if (block?.phase === "complete" && event.text !== undefined) updateActivityAvailability({ reasoning: "supported" });
        if (block) push({ kind: "reasoning", block });
      };
      // A recovery retry is a separate harness execution, but its early tool
      // activity has already reached the client and remains part of the turn's
      // audit trail. Keep it for persistence and namespace retry ids so a
      // same-name hook cannot upsert over the first attempt's tool bubble.
      const priorAttemptTools: ReturnType<ToolCallTracker["snapshot"]> = [];
      // JSONL frames can be replayed or reordered. Hold a completion until
      // its request/start arrives so the shared tracker emits one settled
      // tool bubble instead of later synthesizing a failure for the call.
      let pendingCopilotToolCompletions = new Map<
        string,
        { output: string | undefined; isError: boolean }
      >();
      const MAX_PENDING_COPILOT_TOOL_COMPLETIONS = 64;
      let claudeEnvelopeToolsEnabled =
        binding.harness !== "claude" ||
        (claudeCompatibility?.kind === "compatible" && !claudeCompatibility.stale);
      // Local Coven hook lines remain useful evidence independently of the
      // versioned stream-json envelope. SSH stdout has no equivalent provenance.
      const claudeHookEvidenceEnabled = binding.harness !== "claude" || !sshRuntime;
      const claudeDiagnostic = claudeCompatibility
        ? claudeCompatibilityDiagnostic(claudeCompatibility)
        : binding.harness === "claude" && sshRuntime
          ? "Claude Code tool activity cannot be verified on an SSH host; chat text will continue without tool bubbles."
          : null;
      if (claudeDiagnostic) {
        // Emit the fallback state before the child produces output: an absent
        // or immediately-failing CLI must not hide the only useful diagnostic.
        pushProgress("claude-runtime-compatibility", claudeDiagnostic, "notice");
      }
      // A fallback reason is already a user-visible compatibility diagnostic.
      // Later malformed frames still get a redacted log fingerprint, but must
      // not overwrite that truthful state with a second, conflicting error.
      let claudeCompatibilityDiagnosticSent = Boolean(claudeDiagnostic);
      let claudeFallbackFingerprintLogged = false;
      let claudeUnsupportedFrameDiagnosticSent = false;
      // Quarantine profile-selected tool decoding for the rest of the stream.
      // Text and independently observed local hook evidence still work.
      const reportClaudeFrameIncompatibility = (frame: unknown, reason: "malformed" | "unsupported") => {
        claudeEnvelopeToolsEnabled = false;
        updateActivityAvailability({ tools: claudeHookEvidenceEnabled ? "partial" : "disabled", reasoning: "disabled" });
        if (claudeUnsupportedFrameDiagnosticSent) return;
        claudeUnsupportedFrameDiagnosticSent = true;
        console.warn(
          reason === "malformed"
            ? "[chat] Claude stream frame could not be decoded"
            : "[chat] Claude tool frame ignored by compatibility profile",
          { fingerprint: redactedEventFingerprint(frame) },
        );
        if (claudeCompatibilityDiagnosticSent) return;
        claudeCompatibilityDiagnosticSent = true;
        pushProgress(
          "claude-runtime-compatibility",
          reason === "malformed"
            ? "A Claude Code stream frame could not be decoded; stream-json tool bubbles are disabled, but local hook evidence will still be shown when available."
            : "A Claude Code tool frame is not supported by the selected compatibility profile; stream-json tool bubbles are disabled, but local hook evidence will still be shown when available.",
          "notice",
        );
      };
      const settleUnfinishedTools = () => {
        for (const block of reasoningTracker.settle()) push({ kind: "reasoning", block });
        for (const toolEv of toolTracker.settleUnfinished()) {
          push({ kind: "tool_use", ...toolEv });
        }
      };
      const resetToolTrackerForRetry = () => {
        settleUnfinishedTools();
        push({ kind: "assistant_replace", text: "" });
        // The prior attempt's assistant text is intentionally discarded before
        // retrying, so place retained tool records at the start of the final
        // response instead of preserving offsets into text that no longer
        // exists.
        priorAttemptTools.push(...toolTracker.snapshot().map((event) => ({ ...event, textOffset: 0 })));
        priorAttemptReasoning.push(...reasoningTracker.snapshot().map((block) => ({ ...block, textOffset: 0 })));
        toolAttempt += 1;
        toolTracker = new ToolCallTracker(Date.now, `retry-${toolAttempt}:`, toolObservationContext);
        reasoningTracker = new ReasoningBlockTracker(toolObservationContext, toolTracker.attemptId);
        pendingCopilotToolCompletions = new Map();
        // A new process attempt needs its own report; it cannot inherit the
        // resolved model from a failed attempt, even with the same argv.
        if (responseMetadata.runtimeIdentity) {
          const identity = responseMetadata.runtimeIdentity;
          responseMetadata.runtimeIdentity = { ...identity, model: null,
            ...(identity.activity && identity.activity.reasoning !== "disabled"
              ? { activity: { ...identity.activity, reasoning: launchActivity.reasoning } } : {}),
          };
        }
        confirmedModel = null;
        delete responseMetadata.confirmedModel;
        publishRuntimeIdentity();
      };
      // Keep stderr off the assistant stream — surface it only on failure
      // or empty-success so users don't see raw 401 traces mid-bubble.
      const stderrTail: string[] = [];
      const STDERR_KEEP = 15;
      // Keep only the verdict. Claude and Copilot diagnostics may contain
      // project text or credentials, and their raw stderr is intentionally
      // discarded before the error reaches Chat.
      let runtimeAuthKind: "login" | "configuration" | null = null;
      const recordRuntimeAuthKind = (kind: "login" | "configuration" | null | undefined) => {
        if (kind === "configuration" || (kind === "login" && !runtimeAuthKind)) runtimeAuthKind = kind;
      };
      // A spent plan allowance or a throttled request (#5938). Only the
      // verdict is kept, and it only upgrades (null → rate → quota): a quota
      // notice followed by a 429 line is still a quota, which needs a model
      // switch rather than a retry. Recorded BEFORE every disclosure filter so
      // the classifier sees text the diagnostics deliberately withhold.
      let runtimeUsageLimit: "quota" | "rate" | null = null;
      const recordUsageLimitKind = (kind: "quota" | "rate" | null | undefined) => {
        if (kind === "quota" || (kind === "rate" && !runtimeUsageLimit)) runtimeUsageLimit = kind;
      };
      const recordUsageLimit = (text: unknown) => {
        recordUsageLimitKind(parseHarnessUsageLimit(text, binding.harness)?.kind);
      };
      // Claude Code also delivers "Not logged in · Please run /login" as
      // CLI-authored assistant text (#7201). Cave answers that with its own
      // sign-in card, so the notice is never part of the reply. Call this only
      // for `<synthetic>` text: a model that writes those words is a reply.
      let claudeSignInNotice = false;
      const withholdSyntheticNotice = (text: string): boolean => {
        recordUsageLimit(text);
        const kind = parseHarnessAuthFailure(text, binding.harness)?.kind;
        if (!kind) return false;
        recordRuntimeAuthKind(kind);
        claudeSignInNotice = true;
        return true;
      };
      // Some harnesses (notably codex) route their error output through
      // stdout, where the AssistantFilter discards it. Capture any stdout
      // lines that look like errors as a fallback for the diagnostic.
      const stdoutErrTail: string[] = [];
      const STDOUT_ERR_KEEP = 10;
      const ERR_LINE_RE =
        /\b(error|failed|denied|unauthori[sz]ed|invalid|refused|missing|not found|401|403|500)\b/i;
      const recordStdoutErrorTail = (text: string, force = false) => {
        for (const part of text.split(/\r?\n/)) {
          const trimmed = part.trim();
          if (["codex", "claude", "copilot"].includes(binding.harness)) {
            recordRuntimeAuthKind(parseHarnessAuthFailure(trimmed, binding.harness)?.kind);
          }
          recordUsageLimit(trimmed);
          if (!trimmed || (!force && !ERR_LINE_RE.test(trimmed))) continue;
          stdoutErrTail.push(trimmed);
          if (stdoutErrTail.length > STDOUT_ERR_KEEP) stdoutErrTail.shift();
        }
      };
      // Coven's relayed harness failure (`error` on a result frame) can carry
      // a stderr tail with local paths or credentials. Its raw text feeds the
      // failure classifiers only. The renderable tail, which the empty-response
      // diagnostic copies into persisted assistant text (an SSH run, or a
      // result error followed by exit 0), gets a fixed line instead.
      const relayedErrTail: string[] = [];
      const RELAYED_ERROR_WITHHELD =
        "The runtime reported an error; its details were withheld to protect local data.";
      const recordRelayedError = (text: string) => {
        for (const part of text.split(/\r?\n/)) {
          const trimmed = part.trim();
          if (!trimmed) continue;
          if (["codex", "claude", "copilot"].includes(binding.harness)) {
            recordRuntimeAuthKind(parseHarnessAuthFailure(trimmed, binding.harness)?.kind);
          }
          recordUsageLimit(trimmed);
          relayedErrTail.push(trimmed);
          if (relayedErrTail.length > STDOUT_ERR_KEEP) relayedErrTail.shift();
        }
        if (!stdoutErrTail.includes(RELAYED_ERROR_WITHHELD)) {
          recordStdoutErrorTail(RELAYED_ERROR_WITHHELD, true);
        }
      };

      // Set to true when the harness reports its resume failed (rollout DB
      // miss). Triggers a single transparent retry without --continue.
      let resumeFailed = false;

      // Fatal registry conflict from a stale scaffolded manifest whose id a
      // CLI upgrade promoted to built-in (copilot, coven-code). Kills every
      // `coven run` at startup, so the turn ends with no assistant text.
      // Detected from stderr; healed (manifest quarantined) and retried below.
      let adapterConflict: BuiltinAdapterConflict | null = null;
      let openCodeCompatibilityHealthNoticeSent = false;
      let openCodeProtocolQuarantineNoticeSent = false;
      let openCodeStructuredProtocolQuarantined = false;
      let openCodeModelRejected = false;
      let grokCompatibilityHealthNoticeSent = false;
      let grokStructuredProtocolQuarantined = false;
      let grokProtocolQuarantineNoticeSent = false;
      const quarantineGrokProtocol = (
        detail: "malformed-jsonl-event" | "unframed-jsonl-event" | `unknown-event:${string}`,
      ) => {
        grokStructuredProtocolQuarantined = true;
        updateActivityAvailability({ tools: "disabled" });
        quarantineGrokSchema(grokCompatibility?.schema);
        recordStdoutErrorTail("Grok Build emitted a malformed structured event", true);
        if (grokProtocolQuarantineNoticeSent) return;
        grokProtocolQuarantineNoticeSent = true;
        pushProgress(
          "grok-compatibility",
          "Grok Build sent an unrecognized event; future turns will use safe plain chat until a compatible schema is available",
          "notice",
          detail,
        );
      };
      const quarantineOpenCodeProtocol = (
        label: string,
        detail: "malformed-json-event" | "oversized-jsonl-event",
      ) => {
        // Structured-mode stdout can contain arbitrary tool payloads. Keep the
        // error tail and persisted diagnostic value-free.
        recordStdoutErrorTail("OpenCode emitted a malformed JSON event", true);
        openCodeStructuredProtocolQuarantined = true;
        updateActivityAvailability({ tools: "disabled" });
        quarantineOpenCodeSchema(openCodeCompatibility?.schema);
        if (openCodeProtocolQuarantineNoticeSent) return;
        openCodeProtocolQuarantineNoticeSent = true;
        pushProgress("opencode-compatibility", label, "notice", detail);
      };

      // Model intent becomes confirmed only through a recognized native model
      // report. Relay init fields may echo argv and cannot establish identity.
      let confirmedModel: string | null = null;

      // Dedups copilot's streamed text deltas against the full-content
      // assistant.message frame that follows them.
      const copilotText = new CopilotTextAssembler();
      const copilotTranscript = new CopilotMessageTranscript();
      // A changed Copilot tool event must be visible, but diagnostics must
      // remain bounded and never include the event payload (which can contain
      // prompts, paths, or tool output). One status row per safe code avoids
      // flooding the transcript when a newer CLI repeats the frame.
      const copilotProtocolDiagnosticCodes = new Set<string>();

      const reportCopilotProtocolDiagnostic = (code: string, detail: string) => {
        updateActivityAvailability({ tools: "partial" });
        if (copilotProtocolDiagnosticCodes.has(code)) return;
        copilotProtocolDiagnosticCodes.add(code);
        pushProgress(`copilot-protocol-${code}`, "Copilot tool activity needs an update", "notice", detail);
      };

      const rememberPendingCopilotToolCompletion = (
        toolCallId: string,
        completion: { output: string | undefined; isError: boolean },
      ) => {
        // Preserve the first terminal result for an out-of-order call. A
        // replay must not replace an already buffered completion.
        if (pendingCopilotToolCompletions.has(toolCallId)) return;
        if (!pendingCopilotToolCompletions.has(toolCallId) &&
            pendingCopilotToolCompletions.size >= MAX_PENDING_COPILOT_TOOL_COMPLETIONS) {
          const oldest = pendingCopilotToolCompletions.keys().next().value;
          if (oldest) pendingCopilotToolCompletions.delete(oldest);
          reportCopilotProtocolDiagnostic(
            "orphan-tool-completion-limit",
            "Copilot emitted too many unmatched tool completions; some tool details were discarded.",
          );
        }
        pendingCopilotToolCompletions.set(toolCallId, completion);
      };

      const settlePendingCopilotToolCompletion = (toolCallId: string) => {
        const completion = pendingCopilotToolCompletions.get(toolCallId);
        if (!completion) return;
        const toolEv = toolTracker.envelopeToolResult(
          toolCallId,
          completion.output,
          completion.isError,
        );
        if (!toolEv) return;
        pendingCopilotToolCompletions.delete(toolCallId);
        push({ kind: "tool_use", ...toolEv });
      };

      const announceSession = (id: string) => {
        sessionId = id;
        // The client tracks the STABLE conversation id — on resumed
        // turns the harness mints a fresh internal id, which must not
        // leak out as a "new session" (it fragmented every continued
        // chat into one sidebar entry per turn).
        // An unrecorded resume token is not a Cave conversation identity. Its
        // unsupported fallback gets a new stable Cave id before spawning.
        const announcedId = body.sessionId && !openCodeUnrecordedResume
          ? body.sessionId
          : sessionId;
        // A new chat registered with only the client runId (body.sessionId is
        // null until the harness mints the id) — late-key the run so
        // /api/chat/stop and the sessions-list liveness probe reach it by
        // conversation id. runHandle is declared later in this scope but is
        // always initialized before the stream handlers that call announce.
        if (runHandle) addChatRunKeys(runHandle, [announcedId]);
        // First-turn visibility (cave-0g2x): persist a stub conversation with
        // the pending user turn as soon as the id exists, so the sessions
        // list can surface this chat during its entire first turn (and after
        // a mid-turn crash). Best-effort and a no-op for resumed chats; the
        // end-of-stream save strips the stub turn and re-appends the
        // authoritative one under the same id.
        stubWrite = createConversationStub({
          sessionId: announcedId,
          familiarId: body.familiarId,
          harness: binding.harness,
          inferenceRouteId: inferencePlan.route.id,
          ...(responseMetadata.model ? { model: responseMetadata.model } : {}),
          ...(responseMetadata.runtime ? { runtime: responseMetadata.runtime } : {}),
          title: ownsFirstExchangeTitle
            ? chatSummaryTitle({ userText: promptText }) ?? defaultChatTitleForSession(announcedId)
            : defaultChatTitleForSession(announcedId),
          ...(body.origin ? { origin: body.origin } : {}),
          modelIntent: modelIntentForSend(body, modelState),
          userTurn: {
            id: pendingUserTurnId,
            text: promptText,
            ...(persistedAttachments.length ? { attachments: persistedAttachments } : {}),
            ...attentionClearOperationForTurn(body.runId),
            ...persistedTurnControls(body, responseMetadata.retryModel),
          },
        }).then(async (created) => {
          // The session's first prompt landed: start its task (#6562).
          if (created) void dispatchTaskOnFirstSend(announcedId);
          if (created && ownsFirstExchangeTitle) {
            await setDefaultStubTitleAuto(
              announcedId,
              chatSummaryTitle({ userText: promptText }) ?? defaultChatTitleForSession(announcedId),
            );
          }
          return created;
        }).catch(() => {
          // A lost stub still saves the turn at stream close; don't strand the task.
          void dispatchTaskOnFirstSend(announcedId);
          return undefined;
        });
        push({ kind: "session", sessionId: announcedId });
      };

      // Formatted OpenCode output carries no native session id. Cave still
      // needs a stable conversation identity so a plain-mode first response
      // is persisted and visible after reload; native resume remains disabled
      // below and falls back to recent-context replay.
      if (openCodeUnrecordedResume) {
        announceSession(crypto.randomUUID());
      } else if (openCodeDirect && !sessionId) {
        // Cave owns the conversation identity in both structured and plain
        // modes. Structured frames may announce a different native OpenCode
        // token; retain that separately rather than exposing it as the chat id.
        announceSession(crypto.randomUUID());
      }

      // Hermes's `-Q` mode reserves stdout for the reply and writes the
      // resumable id to stderr as `session_id: <id>`. Do not announce it
      // until a zero exit confirms the reply: a failed CLI can print an id
      // before its authentication/configuration error.
      let hermesStderrBuffer = "";
      let pendingHermesSessionId: string | null = null;
      const captureHermesSessionFromStderr = (text: string, flush = false) => {
        if (!hermesDirect || sessionId) return;
        hermesStderrBuffer += text;
        const lines = hermesStderrBuffer.split(/\r?\n/);
        hermesStderrBuffer = flush ? "" : (lines.pop() ?? "");
        for (const line of lines) {
          const hermesSession = line.trim().match(/^session_id:\s*(\S+)\s*$/i);
          if (hermesSession) {
            pendingHermesSessionId = hermesSession[1];
            return;
          }
        }
      };

      const handleLine = createChatSendLineParser({
        state: {
          get replyLaunchId() { return replyLaunchId; },
          set replyLaunchId(v) { replyLaunchId = v; },
          get sessionId() { return sessionId; },
          get grokSessionId() { return grokSessionId; },
          set grokSessionId(v) { grokSessionId = v; },
          get openCodeSessionId() { return openCodeSessionId; },
          set openCodeSessionId(v) { openCodeSessionId = v; },
          get agyConversationId() { return agyConversationId; },
          set agyConversationId(v) { agyConversationId = v; },
          get agyTurnUsage() { return agyTurnUsage; },
          set agyTurnUsage(v) { agyTurnUsage = v; },
          get agyFailure() { return agyFailure; },
          set agyFailure(v) { agyFailure = v; },
          get agyQuietEnds() { return agyQuietEnds; },
          set agyQuietEnds(v) { agyQuietEnds = v; },
          get agyRefusalTitle() { return agyRefusalTitle; },
          set agyRefusalTitle(v) { agyRefusalTitle = v; },
          get agyUnknownEventNoticeSent() { return agyUnknownEventNoticeSent; },
          set agyUnknownEventNoticeSent(v) { agyUnknownEventNoticeSent = v; },
          get codexSessionId() { return codexSessionId; },
          set codexSessionId(v) { codexSessionId = v; },
          get codexUnknownEventCount() { return codexUnknownEventCount; },
          set codexUnknownEventCount(v) { codexUnknownEventCount = v; },
          get assistantFilter() { return assistantFilter; },
          get assistantText() { return assistantText; },
          set assistantText(v) { assistantText = v; },
          get claudeWriteDenied() { return claudeWriteDenied; },
          set claudeWriteDenied(v) { claudeWriteDenied = v; },
          get claudeScopeRefused() { return claudeScopeRefused; },
          set claudeScopeRefused(v) { claudeScopeRefused = v; },
          get result() { return result; },
          set result(v) { result = v; },
          get launchFailure() { return launchFailure; },
          set launchFailure(v) { launchFailure = v; },
          get covenCompletedSuccessfulResult() { return covenCompletedSuccessfulResult; },
          set covenCompletedSuccessfulResult(v) { covenCompletedSuccessfulResult = v; },
          get toolTracker() { return toolTracker; },
          get reasoningTracker() { return reasoningTracker; },
          get claudeEnvelopeToolsEnabled() { return claudeEnvelopeToolsEnabled; },
          get claudeFallbackFingerprintLogged() { return claudeFallbackFingerprintLogged; },
          set claudeFallbackFingerprintLogged(v) { claudeFallbackFingerprintLogged = v; },
          get resumeFailed() { return resumeFailed; },
          set resumeFailed(v) { resumeFailed = v; },
          get openCodeCompatibilityHealthNoticeSent() { return openCodeCompatibilityHealthNoticeSent; },
          set openCodeCompatibilityHealthNoticeSent(v) { openCodeCompatibilityHealthNoticeSent = v; },
          get openCodeProtocolQuarantineNoticeSent() { return openCodeProtocolQuarantineNoticeSent; },
          set openCodeProtocolQuarantineNoticeSent(v) { openCodeProtocolQuarantineNoticeSent = v; },
          get openCodeStructuredProtocolQuarantined() { return openCodeStructuredProtocolQuarantined; },
          set openCodeStructuredProtocolQuarantined(v) { openCodeStructuredProtocolQuarantined = v; },
          get openCodeModelRejected() { return openCodeModelRejected; },
          set openCodeModelRejected(v) { openCodeModelRejected = v; },
          get grokCompatibilityHealthNoticeSent() { return grokCompatibilityHealthNoticeSent; },
          set grokCompatibilityHealthNoticeSent(v) { grokCompatibilityHealthNoticeSent = v; },
          get grokStructuredProtocolQuarantined() { return grokStructuredProtocolQuarantined; },
          set grokStructuredProtocolQuarantined(v) { grokStructuredProtocolQuarantined = v; },
          get grokProtocolQuarantineNoticeSent() { return grokProtocolQuarantineNoticeSent; },
          set grokProtocolQuarantineNoticeSent(v) { grokProtocolQuarantineNoticeSent = v; },
          get confirmedModel() { return confirmedModel; },
          set confirmedModel(v) { confirmedModel = v; },
        },
        body,
        binding,
        selectedModel,
        sshRuntime: Boolean(sshRuntime),
        localRuntimePlan,
        writeScopeFile,
        copilotStream,
        copilotSessionHint: argvPlan.copilotSessionHint,
        copilotText,
        copilotTranscript,
        grokDirect,
        grokSessionHint: argvPlan.grokSessionHint,
        grokCompatibility,
        agyDirect,
        agyRefusedCalls,
        openCodeDirect,
        openCodeCompatibility,
        codexDirect,
        codexSchema,
        codexUnknownEventFingerprints,
        hermesDirect,
        claudeCompatibility,
        claudeHookEvidenceEnabled,
        fastTracker,
        boundarySentinel,
        responseMetadata,
        runtimeRefusedCalls,
        resumeErrRe: RESUME_ERR_RE,
        push,
        pushProgress,
        publishRuntimeIdentity,
        updateActivityAvailability,
        announceSession,
        refusalContext,
        noteCodexRefusal,
        observeReasoning,
        reportCopilotProtocolDiagnostic,
        rememberPendingCopilotToolCompletion,
        settlePendingCopilotToolCompletion,
        quarantineGrokProtocol,
        quarantineOpenCodeProtocol,
        reportClaudeFrameIncompatibility,
        withholdSyntheticNotice,
        recordRuntimeAuthKind,
        recordUsageLimitKind,
        recordUsageLimit,
        recordStdoutErrorTail,
        recordRelayedError,
        captureCodexAdapterFailure,
      });

      // One registration covers both attempts (resume retry replaces the
      // child): /api/chat/stop kills whichever child is current and flags the
      // run as user-cancelled. A bare transport abort no longer kills — the
      // turn finishes and persists, bounded by the detach cap.
      let currentChild: ReturnType<typeof spawn> | null = null;
      let currentWarmWorker: WarmHarnessWorker | null = null;
      let currentCodexWarmWorker: CodexAppServerWorker | null = null;
      let codexAppServerFallbackUsed = false;
      let currentHermesAbort: AbortController | null = null;
      const killCurrentChild = () => {
        try {
          if (currentWarmWorker) {
            getSharedHarnessWorkerPool().destroy(currentWarmWorker, true);
            currentWarmWorker = null;
          }
          if (currentCodexWarmWorker) {
            getSharedCodexAppServerPool().destroy(currentCodexWarmWorker, true);
            currentCodexWarmWorker = null;
          }
          currentChild?.kill("SIGTERM");
          currentHermesAbort?.abort();
        } catch {
          /* ignore */
        }
      };
      runHandle = registerAdmittedChatRun(
        admission,
        [body.runId, body.sessionId, sessionId],
        killCurrentChild,
        { runId: body.runId },
      );
      let detachKillTimer: ReturnType<typeof setTimeout> | null = null;
      const armDetachKill = () => {
        if (runHandle.stopRequested || detachKillTimer != null) return;
        detachKillTimer = setTimeout(killCurrentChild, CHAT_DETACH_MAX_MS);
      };
      // Re-attach (GET /api/chat/stream) cancels the pending kill; the last
      // tail dropping re-arms it — but only once the ORIGINAL request is
      // gone, so a resume tail closing can't kill a still-attached turn.
      runBuffer = openRunBuffer([body.runId, body.sessionId], {
        attach: () => {
          if (detachKillTimer != null) {
            clearTimeout(detachKillTimer);
            detachKillTimer = null;
          }
        },
        detach: () => {
          if (req.signal.aborted) armDetachKill();
        },
      }, runHandle);
      publishRuntimeIdentity();

      const runAttempt = createChatSendAttemptRunner({
        state: {
          get sessionId() { return sessionId; },
          get agyProcessFailed() { return agyProcessFailed; },
          set agyProcessFailed(v) { agyProcessFailed = v; },
          get codexSessionId() { return codexSessionId; },
          set codexSessionId(v) { codexSessionId = v; },
          get hermesResponseId() { return hermesResponseId; },
          set hermesResponseId(v) { hermesResponseId = v; },
          get hermesPreviousResponseId() { return hermesPreviousResponseId; },
          get assistantFilter() { return assistantFilter; },
          get assistantText() { return assistantText; },
          set assistantText(v) { assistantText = v; },
          get jsonBuf() { return jsonBuf; },
          set jsonBuf(v) { jsonBuf = v; },
          get stdoutDecoder() { return stdoutDecoder; },
          get claudeWriteDenied() { return claudeWriteDenied; },
          get claudeScopeRefused() { return claudeScopeRefused; },
          set claudeScopeRefused(v) { claudeScopeRefused = v; },
          get claudeScopeStderr() { return claudeScopeStderr; },
          set claudeScopeStderr(v) { claudeScopeStderr = v; },
          get result() { return result; },
          set result(v) { result = v; },
          get launchFailure() { return launchFailure; },
          set launchFailure(v) { launchFailure = v; },
          get covenBackedProcessFailed() { return covenBackedProcessFailed; },
          set covenBackedProcessFailed(v) { covenBackedProcessFailed = v; },
          get covenBackedExitCode() { return covenBackedExitCode; },
          set covenBackedExitCode(v) { covenBackedExitCode = v; },
          get covenCompletedSuccessfulResult() { return covenCompletedSuccessfulResult; },
          get grokProcessFailed() { return grokProcessFailed; },
          set grokProcessFailed(v) { grokProcessFailed = v; },
          get toolTracker() { return toolTracker; },
          get runtimeAuthKind() { return runtimeAuthKind; },
          get resumeFailed() { return resumeFailed; },
          set resumeFailed(v) { resumeFailed = v; },
          get adapterConflict() { return adapterConflict; },
          set adapterConflict(v) { adapterConflict = v; },
          get confirmedModel() { return confirmedModel; },
          set confirmedModel(v) { confirmedModel = v; },
          get pendingHermesSessionId() { return pendingHermesSessionId; },
          get currentChild() { return currentChild; },
          set currentChild(v) { currentChild = v; },
          get currentWarmWorker() { return currentWarmWorker; },
          set currentWarmWorker(v) { currentWarmWorker = v; },
          get currentCodexWarmWorker() { return currentCodexWarmWorker; },
          set currentCodexWarmWorker(v) { currentCodexWarmWorker = v; },
          get codexAppServerFallbackUsed() { return codexAppServerFallbackUsed; },
          set codexAppServerFallbackUsed(v) { codexAppServerFallbackUsed = v; },
          get currentHermesAbort() { return currentHermesAbort; },
          set currentHermesAbort(v) { currentHermesAbort = v; },
        },
        req,
        body,
        binding,
        existingConversation,
        runHandle,
        harnessPrompt,
        cwd,
        sshRuntime,
        localRuntimePlan,
        inferencePlan,
        hermesApi,
        hermesDirect,
        hermesLaunchModel,
        hermesReasoningEffort,
        hermesVerbosity,
        openCodeDirect,
        openCodeCompatibility,
        copilotStream,
        grokDirect,
        agyDirect,
        codexDirect,
        codexDirectLaunch,
        codexDirectLaunchModel,
        localCodexKey,
        localClaudeKey,
        directCodexKey,
        wrappedCodexKey,
        localCodexConfigArgs,
        warmCodexAppServerEligible,
        warmCovenStreamEligible,
        freshNativeSessionRequired,
        claudeScopedWrite,
        claudeWriteScopeSupported,
        permissionForwardingEnabled,
        writeScopeFile,
        forwardModel,
        forwardSpeed,
        forwardFastMode,
        forwardPermission,
        forwardAddDirs,
        forwardReasoning,
        forwardCodexSpeed,
        grantDirs,
        runtimeAccessFingerprint,
        responseMetadata,
        boundarySentinel,
        stderrTail,
        stdoutErrTail,
        stderrKeep: STDERR_KEEP,
        maxOpenCodeJsonlFrameBytes: MAX_OPENCODE_JSONL_FRAME_BYTES,
        resumeErrRe: RESUME_ERR_RE,
        assertLaunchFoldersUnchanged,
        armDetachKill,
        push,
        pushProgress,
        publishRuntimeIdentity,
        announceSession,
        observeReasoning,
        noteCodexRefusal,
        recordRuntimeAuthKind,
        recordUsageLimit,
        recordStdoutErrorTail,
        captureHermesSessionFromStderr,
        quarantineOpenCodeProtocol,
        handleLine,
      });
      const turnSpawnStartMs = Date.now();
      // Codex's native-chat route is a two-layer launch: Cave starts Coven,
      // then Coven starts Codex. Preflight with the exact command, fixed args,
      // and familiar-scoped environment that the local plan will spawn.
      const codexLaunchPlan =
        !sshRuntime && binding.harness === "codex" && localRuntimePlan?.runner === "coven"
          ? {
              command: localRuntimePlan.command,
              fixedArgs: localRuntimePlan.fixedArgs,
              ...(localRuntimePlan.unresolvedWindowsShim ? { unresolvedWindowsShim: true as const } : {}),
            }
          : null;
      if (codexLaunchPlan && localRuntimePlan) {
        const availability = await probeCodexRuntimeAvailability({
          launch: codexLaunchPlan,
          env: localRuntimePlan.env,
        });
        codexFallbackAdapterAvailability = availability;
        if (availability.state !== "ready") {
          launchFailure = { code: availability.code, message: availability.message };
          result.is_error = true;
          pushProgress(
            "harness-start",
            "codex failed to start",
            "error",
            availability.message,
            Date.now() - turnSpawnStartMs,
          );
          push({ kind: "error", code: availability.code, message: availability.message });
        }
      }
      if (!launchFailure) {
      // Codex compatibility fallback notice (cave-53iko.1): when a local
      // Codex chat stays on the generic Coven transport for a noteworthy
      // reason (probe unavailable, unsupported version, capability mismatch),
      // say so once — exactly parallel to the OpenCode health notice below.
      // The turn then continues down the existing `coven run codex` path.
      if (
        binding.harness === "codex" &&
        !sshRuntime &&
        codexRouting.mode === "fallback" &&
        codexRouting.compatibilityDiagnostic
      ) {
        pushProgress(
          "codex-compatibility",
          codexRouting.compatibilityDiagnostic,
          "notice",
          codexRouting.diagnosticCode ?? undefined,
        );
      }
      // A compatibility decision is meaningful even when the CLI exits before
      // stdout. Announce it before spawning instead of relying on handleLine.
      if (openCodeDirect && !openCodeCompatibilityHealthNoticeSent && openCodeCompatibility?.diagnostic) {
        openCodeCompatibilityHealthNoticeSent = true;
        const diagnostic = openCodeCompatibility.diagnostic === "capability-probe-unavailable"
          ? "Couldn't verify OpenCode JSON events; continuing in plain chat without tool activity"
          : openCodeCompatibility.diagnostic === "capability-probe-fallback"
            ? "OpenCode capability probe was unavailable; using recently verified JSON event support"
          : openCodeCompatibility.diagnostic === "json-format-unavailable"
          ? "This OpenCode client does not advertise JSON events; continuing without tool activity"
          : openCodeCompatibility.diagnostic === "no-compatible-schema"
            ? "This OpenCode client has no verified tool-event schema; continuing without tool activity"
            : openCodeCompatibility.diagnostic === "schema-quarantined"
              ? "OpenCode's structured event protocol was quarantined; continuing without tool activity"
            : openCodeCompatibility.diagnostic === "cached-schema-unavailable"
              ? "OpenCode's compatibility registry is unavailable; continuing in plain chat without tool activity"
            : openCodeCompatibility.bundleSource === "built-in"
              ? "OpenCode schema refresh was not trusted; using the shipped compatible parser"
              : "OpenCode schema refresh was not trusted; using the last known compatible parser";
        pushProgress(
          "opencode-compatibility",
          diagnostic,
          "notice",
          openCodeCompatibility.diagnostic,
        );
      }
      if (openCodeFreshSessionForCompatibility) {
        pushProgress(
          "opencode-compatibility",
          openCodeUnrecordedResume
            ? "This OpenCode session is not recorded locally and this client cannot resume it; starting a fresh chat"
            : openCodeCompatibilityRetry?.replayedHistory
            ? openCodeSessionUnavailable
              ? "This OpenCode client cannot resume sessions; replaying recent context in a fresh chat"
              : "This conversation has no resumable OpenCode session; replaying recent context in a fresh chat"
            : openCodeSessionUnavailable
              ? "This OpenCode client cannot resume sessions; starting a fresh chat"
              : "This conversation has no resumable OpenCode session; starting a fresh chat",
          "notice",
          "session-unavailable",
        );
      }
      if (hermesNeedsContextReplay) {
        const replay = buildResumeRetryPrompt(harnessPrompt, existingConversation);
        pushProgress(
          "resume-retry",
          replay.replayedHistory
            ? "No Responses session found; replaying recent context into a fresh chat"
            : "No Responses session found; starting a fresh chat",
          "done",
        );
        await runAttempt(buildArgs(null, replay.prompt), replay.prompt);
      } else {
        await runAttempt(args, flowDiscussionReplay?.prompt);
      }

      // Copilot can silently close an expired native session with no result
      // frame or assistant text. This can surface as either exit code 0 or a
      // nonzero process exit, so retry both blank resumed-attempt shapes while
      // preserving explicit successful empty results and every fresh-session
      // boundary above.
      if (shouldRetryBlankCopilotResume({
        hasCopilotStream: Boolean(copilotStream),
        resumeTarget,
        runtimeAccessRefreshNeeded,
        inferenceRouteRefreshNeeded,
        stopRequested: runHandle.stopRequested,
        launchFailed: Boolean(launchFailure),
        assistantText,
        durationMs: result.duration_ms,
        resultIsError: result.is_error,
      })) {
        resumeFailed = true;
      }

      // Self-heal (cave-1c05): a stale scaffolded manifest whose id the
      // installed CLI now ships as a built-in harness makes the registry load
      // fatal, killing the run before any assistant output. Quarantine the
      // manifest the CLI named (rename off the scanned `.json` extension) and
      // retry the same turn. Bounded: several stale manifests can conflict,
      // but each pass must have healed a new one to continue. Local runs
      // only — an SSH runtime's error names a remote path.
      for (
        let heals = 0;
        heals < 3 && adapterConflict && !sshRuntime && !runHandle.stopRequested;
        heals++
      ) {
        const conflict: BuiltinAdapterConflict = adapterConflict;
        const healed = await healBuiltinShadowedManifest(conflict);
        if (!healed) break;
        pushProgress(
          "adapter-heal",
          `Quarantined stale ${conflict.id} adapter manifest; retrying`,
          "running",
          conflict.manifestPath,
        );
        assistantFilter = new AssistantFilter({ passthrough: rawStdoutHarness });
        assistantText = "";
        jsonBuf = "";
        stdoutDecoder = new StringDecoder("utf8");
        result = {};
        resetToolTrackerForRetry();
        openCodeModelRejected = false;
        copilotText.reset();
        copilotTranscript.reset();
        stderrTail.length = 0;
        stdoutErrTail.length = 0;
        relayedErrTail.length = 0;
        runtimeAuthKind = null;
        runtimeUsageLimit = null;
        claudeSignInNotice = false;
        codexAdapterFailure = null;
        covenBackedProcessFailed = false;
        covenBackedExitCode = null;
        covenCompletedSuccessfulResult = false;
        resumeFailed = false;
        adapterConflict = null;
        // Settle the heal step BEFORE the retry attempt runs (same shape as
        // the resume-retry step below): the quarantine itself is finished at
        // relaunch, and a step left "running" until the attempt ended would
        // headline the activity strip for the whole reply.
        pushProgress(
          "adapter-heal",
          `Stale ${conflict.id} adapter manifest quarantined; retried`,
          "done",
          conflict.manifestPath,
        );
        await runAttempt(args, flowDiscussionReplay?.prompt);
      }

      // Transparent retry: if codex reported its rollout-resume failed and
      // we had been resuming, start a fresh thread (no --continue) so the
      // user's prompt still gets answered. A fresh harness session has no
      // history of its own, so replay the recent conversation into the prompt —
      // otherwise the familiar answers as if the thread just started and the
      // user has to remind it of everything said so far.
      if (resumeFailed && body.sessionId) {
        const retry = buildResumeRetryPrompt(harnessPrompt, existingConversation);
        pushProgress(
          "resume-retry",
          retry.replayedHistory
            ? "Resume failed; replaying recent context into a fresh chat"
            : "Resume failed; starting a fresh chat",
          "running",
        );
        sessionId = null;
        replyLaunchId = undefined;
        // A failed Hermes resume may have printed a stale session id before
        // exiting. The fresh retry must not announce or persist that token.
        pendingHermesSessionId = null;
        hermesStderrBuffer = "";
        // The failed resumed stream can echo the stale native token before its
        // error frame. This retry deliberately omits --session, so retaining
        // that token would persist it again if the fresh process exits before
        // announcing a replacement session.
        openCodeSessionId = null;
        // Same for a failed direct Codex resume: the fresh attempt's
        // thread.started supplies the replacement thread id.
        codexSessionId = null;
        // And for AGY: the fresh attempt's init supplies a new conversation.
        agyConversationId = null;
        agyTurnUsage = undefined;
        agyFailure = null;
        agyProcessFailed = false;
        hermesResponseId = null;
        hermesPreviousResponseId = null;
        assistantFilter = new AssistantFilter({ passthrough: rawStdoutHarness });
        assistantText = "";
        jsonBuf = "";
        stdoutDecoder = new StringDecoder("utf8");
        result = {};
        resetToolTrackerForRetry();
        openCodeModelRejected = false;
        copilotText.reset();
        copilotTranscript.reset();
        stderrTail.length = 0;
        stdoutErrTail.length = 0;
        relayedErrTail.length = 0;
        runtimeAuthKind = null;
        runtimeUsageLimit = null;
        claudeSignInNotice = false;
        codexAdapterFailure = null;
        covenBackedProcessFailed = false;
        covenBackedExitCode = null;
        covenCompletedSuccessfulResult = false;
        resumeFailed = false;
        // Settle the retry step BEFORE the fresh attempt runs, not after it
        // finishes: the step's own work (rebuild context, relaunch) is done
        // the moment the fresh run launches. Left "running" until the attempt
        // ended, "Resume failed…" stayed the live headline in the activity
        // strip for the entire reply — minutes of what read like an
        // unresolved failure while the fresh chat streamed fine underneath.
        pushProgress(
          "resume-retry",
          retry.replayedHistory
            ? "Recent context replayed into a fresh chat"
            : "Fresh chat started",
          "done",
        );
        await runAttempt(buildArgs(null, retry.prompt), retry.prompt);
      }
      }

      markChatRunTransportSettled(runHandle);
      // Unknown direct-Codex protocol events surface as ONE safe diagnostic
      // per turn: a count plus up to three shape fingerprints. The payloads
      // themselves were never rendered, persisted, or logged.
      if (codexDirect && codexUnknownEventCount > 0) {
        pushProgress(
          "codex-compatibility",
          codexUnknownEventCount === 1
            ? "Codex sent an unrecognized protocol event; its content was not shown"
            : `Codex sent ${codexUnknownEventCount} unrecognized protocol events; their content was not shown`,
          "notice",
          [...codexUnknownEventFingerprints].join(", "),
        );
        // Cave's own check passed this version, but a real reply was unreadable.
        // Believe the reply: the next message goes through Coven instead.
        if (
          codexRouting.mode === "direct" && codexRouting.selfChecked && codexRouting.report.version &&
          !launchFailure && !runHandle.stopRequested && !result.is_error && !assistantText.trim()
        ) {
          await distrustCodexVersion(codexRouting.report.version);
        }
      }

      // A Codex adapter can disappear or become misconfigured after the
      // bounded preflight passed. Coven has started in this branch, so map
      // only its adapter-level evidence back to the same actionable Codex
      // state; runtime sign-in errors are classified separately below.
      // The adapter-evidence mapping below is about Coven's adapter layer;
      // the direct spawn has no Coven in front of it and keeps the shared
      // direct-runner failure diagnostics instead.
      if (!launchFailure && !runHandle.stopRequested && binding.harness === "codex" && !codexDirect && !assistantText.trim()) {
        const adapterFailure = codexAdapterFailure
          ?? codexAdapterFailureAvailability([...stderrTail, ...stdoutErrTail, ...relayedErrTail].join("\n"));
        if (adapterFailure) {
          launchFailure = { code: adapterFailure.code, message: adapterFailure.message };
          result.is_error = true;
          pushProgress("harness-start", "codex failed to start", "error", adapterFailure.message);
          push({ kind: "error", code: adapterFailure.code, message: adapterFailure.message });
      }
      }

      // A chat on another computer signs in there: Cave's window would sign in
      // this one instead.
      if (!launchFailure && sshRuntime && !runHandle.stopRequested && result.is_error && claudeSignInNotice) {
        const message = "Claude Code is signed out on this chat's remote computer. Run `claude auth login` there, then retry.";
        launchFailure = { code: "harness_auth_remote_required", message };
        pushProgress("harness-auth", "Runtime sign-in required", "error", message);
        push({ kind: "error", ...launchFailure, harness: binding.harness });
      }

      if (!launchFailure && !sshRuntime && !runHandle.stopRequested && result.is_error && (claudeSignInNotice || !assistantText.trim())
          && ["codex", "claude", "copilot", "grok", "opencode"].includes(binding.harness)
          && (runtimeAuthKind
            || [...stderrTail, ...stdoutErrTail].some((line) => parseHarnessAuthFailure(line, binding.harness)))) {
        for (const line of [...stderrTail, ...stdoutErrTail]) {
          recordRuntimeAuthKind(parseHarnessAuthFailure(line, binding.harness)?.kind);
        }
        const configuration = localCodexKey || localClaudeKey || runtimeAuthKind === "configuration";
        const code = configuration ? "harness_auth_configuration_required" : "harness_auth_required";
        const label = parseHarnessAuthFailure("authentication required", binding.harness)?.harnessLabel ?? "The runtime";
        const message = configuration
          ? `${label} needs its API key or credentials repaired in this familiar's Vault. Open the Vault, then retry.`
          : `${label} needs sign-in. Connect it, then retry.`;
        launchFailure = { code, message };
        pushProgress("harness-auth", configuration ? "Runtime credentials need repair" : "Runtime sign-in required", "error", message);
        push({ kind: "error", code, message, harness: binding.harness });
      }

      // A spent plan allowance or throttled request (#5938). Unlike the auth
      // block this does NOT require empty assistant text: Claude Code delivers
      // its quota notice AS assistant text (a `<synthetic>` envelope), so the
      // transcript is never empty. Chat gets a one-turn model switch for a
      // quota and keeps the plain Retry for throttling. The error event
      // carries the Cave model id the send asked for, never provider text.
      if (!launchFailure && !sshRuntime && !runHandle.stopRequested && result.is_error && runtimeUsageLimit) {
        const quota = runtimeUsageLimit === "quota";
        const code = quota ? "harness_usage_limit" : "harness_rate_limited";
        const label = parseHarnessUsageLimit("usage limit reached", binding.harness)?.harnessLabel ?? "The runtime";
        const message = quota
          ? `${label} usage limit reached for ${selectedModel ?? "the runtime's default model"}.`
          : `${label} is rate-limiting requests. Wait a moment, then retry.`;
        launchFailure = { code, message };
        pushProgress("harness-usage-limit", quota ? "Runtime usage limit reached" : "Runtime rate-limited", "error", message);
        push({ kind: "error", code, message, harness: binding.harness, model: selectedModel ?? null });
      }

      // Coven may relay a failed native turn and itself exit 0. A recognized
      // failure still needs safe guidance; unknown zero-exit reports keep the
      // existing redacted empty-response path. Never classify assistant prose.
      const runtimeProcessReason = binding.harness === "codex" && !codexDirect && !sshRuntime
        ? classifyRuntimeProcessFailure([...stderrTail, ...relayedErrTail].join("\n"))
        : "unknown";
      // Older adapters sometimes return only an opaque failure. Ask the local
      // runtime itself after all more specific recovery paths had their turn.
      if (!launchFailure && !sshRuntime && !runHandle.stopRequested && !assistantText.trim()
          && runtimeProcessReason === "unknown" && binding.harness === "codex" && codexDirectLaunch && localRuntimePlan
          && codexLaunchAvailability?.state === "ready"
          && !localCodexKey && await codexNeedsLogin(codexDirectLaunch, localRuntimePlan.env)
          && !runHandle.stopRequested) {
        const message = "Sign in to Codex, then retry your message.";
        launchFailure = { code: "harness_auth_required", message };
        result.is_error = true;
        pushProgress("harness-auth", "Codex sign-in required", "error", message);
        push({ kind: "error", ...launchFailure, harness: binding.harness });
      }

      if (!launchFailure && !runtimeUsageLimit && !assistantText.trim()
          && (covenBackedProcessFailed || (result.is_error && runtimeProcessReason !== "unknown"))) {
        const failedRunner = binding.harness === "codex"
          ? "codex"
          : binding.harness === "claude"
            ? "claude"
            : "coven";
        const emittedDiagnostic = stderrTail.length > 0 || stdoutErrTail.length > 0;
        const detail = covenBackedExitCode == null
          ? emittedDiagnostic
            ? "Runtime diagnostic output was withheld to protect local data."
            : "The runtime did not emit an error message."
          : emittedDiagnostic
            ? `Exit code ${covenBackedExitCode}; runtime diagnostic output was withheld to protect local data.`
            : `Exit code ${covenBackedExitCode}; the runtime did not emit an error message.`;
        const failure = runtimeProcessFailure(failedRunner, {
          exitCode: covenBackedExitCode,
          emittedDiagnostic,
          reason: runtimeProcessReason,
        });
        launchFailure = failure;
        result.is_error = true;
        pushProgress("harness-start", `${binding.harness} exited with an error`, "error", failure.message);
        pushProgress("runtime-process", `${binding.harness} process failure`, "error", detail);
        const diagnostics = runtimeLaunchDiagnostics({
          runner: failedRunner,
          exitCode: covenBackedExitCode,
          emittedDiagnostic,
          reason: runtimeProcessReason,
          ...(localRuntimePlan
            ? {
                launcher: {
                  identity: "coven",
                  command: localRuntimePlan.command,
                  availability: localRuntimePlan.availability,
                  env: localRuntimePlan.env,
                },
              }
            : {}),
          ...(binding.harness === "codex" && codexFallbackAdapterAvailability && localRuntimePlan
            ? {
                adapter: {
                  identity: "codex",
                  command: localRuntimePlan.command,
                  availability: codexFallbackAdapterAvailability,
                  env: localRuntimePlan.env,
                  source: "coven-adapter" as const,
                },
              }
            : {}),
        });
        pushProgress(
          "runtime-launch-diagnostics",
          "Runtime launch diagnostics captured",
          "error",
          JSON.stringify(diagnostics),
        );
        push({ kind: "error", code: failure.code, message: failure.message, harness: binding.harness });
      }

      // AGY failures map to fixed copy. A stop is not a failure, and a missing
      // conversation was already retried fresh above.
      if (
        !launchFailure &&
        agyDirect &&
        !runHandle.stopRequested &&
        (agyFailure !== null || agyProcessFailed) &&
        agyFailure !== "interrupted" &&
        agyFailure !== "conversation_not_found"
      ) {
        const failure = agyFailure
          ? {
              code: agyFailure === "signed_out" ? "harness_auth_required"
                : agyFailure === "timeout" ? RUNTIME_AVAILABILITY_ERROR_CODES.timed_out
                : RUNTIME_AVAILABILITY_ERROR_CODES.process_failed,
              message: agyFailureMessage(agyFailure),
            }
          : runtimeProcessFailure("agy");
        launchFailure = failure;
        result.is_error = true;
        pushProgress("harness-start", "Antigravity CLI did not finish the turn", "error", failure.message);
        if (agyFailure === "timeout") pushProgress("harness-stopped", "Antigravity CLI ran out of time", "error", failure.message);
        push({ kind: "error", code: failure.code, message: failure.message, harness: binding.harness });
      }

      if (!launchFailure && grokProcessFailed && !assistantText.trim()) {
        const failure = runtimeProcessFailure("grok", grokProcessFailed);
        launchFailure = failure;
        result.is_error = true;
        pushProgress("harness-start", "Grok Build did not finish the turn", "error", failure.message);
        push({ kind: "error", code: failure.code, message: failure.message, harness: binding.harness });
      }

      // The runtime refused a call: say what and why once, with the way on,
      // instead of leaving it to the model's prose (#6824, #7104).
      if (runtimeRefusedCalls.length && !runHandle.stopRequested && !launchFailure) {
        const refusal = turnRefusal(runtimeDisplayLabel(binding.harness), runtimeRefusedCalls, refusalContext(), { ended: !assistantText.trim() });
        if (refusal) {
          const familiarName = binding.display_name?.trim() || body.familiarId;
          const copy = refusalCopy(refusal, familiarName);
          const message = refusalMessage(refusal, familiarName);
          pushProgress("runtime-write-denied", copy.title, "error", message);
          push({ kind: "error", code: "action_refused", message, harness: binding.harness, refusal });
        }
      }

      // User cancel (CHAT-D5-02): when the client stops the response
      // (Esc/Stop → POST /api/chat/stop), the harness child gets SIGTERM —
      // usually before any "result" event. Without this guard the
      // empty-response diagnostic below fabricates an auth-hint error and
      // saves it, so reloading the chat rewrote the user's cancel into a
      // harness error. Persist the honest record instead: the partial text
      // streamed so far (or a minimal "(cancelled)" marker), never an error,
      // and skip the diagnostic SSE chunk — the client already rendered its
      // own cancelled state and is gone. A bare transport abort (signal loss,
      // closed tab) is NOT a cancel: the turn ran to completion and persists
      // as a normal reply the client recovers on resync.
      await finalizeChatSendTurn({
        body,
        config,
        binding,
        existingConversation,
        runHandle,
        runBuffer,
        displayProjection,
        assistantText,
        result,
        launchFailure,
        startedThenStopped: STARTED_THEN_STOPPED,
        agyRefusalTitle,
        stderrTail,
        stdoutErrTail,
        relayedErrTail,
        sessionId,
        sshRuntime,
        cwd,
        harnessPrompt,
        promptText,
        turnSpawnStartMs,
        boundarySentinel,
        openCodeDirect,
        openCodeCompatibility,
        openCodeLaunchModel,
        openCodeModelRejected,
        openCodeNativeResumeUsed: argvPlan.openCodeNativeResumeUsed,
        openCodeUnrecordedResume,
        openCodeSessionId,
        grokDirect,
        grokCompatibility,
        grokLaunchModel,
        grokForwardModel,
        grokSessionId,
        grokSandboxProfile,
        agyDirect,
        agyConversationId,
        codexDirect,
        codexSessionId,
        hermesDirect,
        hermesApi,
        hermesLaunchModel,
        hermesResponseId,
        copilotStream,
        localRuntimePlan,
        forwardModel,
        desiredModel,
        forwardFastMode,
        confirmedModel,
        runtimeUsageLimit,
        fastTracker,
        appliedModelControlValues,
        responseMetadata,
        modelState,
        grantedProjectRoots,
        resolvedFamiliarWorkspace,
        covenBackedProcessFailed,
        claudeSignInNotice,
        runtimeProcessReason,
        stubWrite,
        pendingUserTurnId,
        ownsFirstExchangeTitle,
        persistedAttachments,
        priorAttemptTools,
        toolTracker,
        priorAttemptReasoning,
        reasoningTracker,
        replyLaunchId,
        persistedCompatibilityDiagnostics,
        untaggedChat,
        runtimeHandoff,
        inferencePlan,
        runtimeAccessFingerprint,
        detachKillTimer,
        attachmentFilePaths,
        push,
        pushProgress,
        settleUnfinishedTools,
        close,
      });
      } finally {
        await writeScopeFile?.dispose().catch(() => console.warn("Could not retire an owned runtime scope file; retained for inspection."));
      }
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
