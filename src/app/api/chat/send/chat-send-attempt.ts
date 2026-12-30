import { spawn, type ChildProcessByStdio, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { stripAnsi } from "@/lib/ansi";
import type { AssistantFilter } from "@/lib/chat-assistant-filter";
import { claudeBuildUnavailable } from "@/lib/chat-access-escape";
import type { createBoundarySentinel } from "@/lib/chat-boundary-sentinel";
import type { ChatResponseMetadata } from "@/lib/chat-response-metadata";
import { runtimeIdentityForLaunch, withReportedRuntimeModel } from "@/lib/chat-runtime-identity";
import {
  flattenToolResultContent,
  formatToolInputValue,
  type ToolCallTracker,
} from "@/lib/chat-tool-events";
import {
  claudeWriteScopeRefusal,
  type prepareClaudeWriteScopeFile,
} from "@/lib/claude-write-scope";
import type { codexLaunchCommand } from "@/lib/codex-bin";
import type { loadConversation } from "@/lib/cave-conversations";
import type { SshFamiliarRuntime } from "@/lib/familiar-runtime";
import { parseHarnessAuthFailure } from "@/lib/harness-failure";
import { harnessSpawnEnv } from "@/lib/harness-spawn-env";
import {
  HermesSseDecoder,
  hermesResponsesUrl,
  isHermesInvalidPreviousResponseIdError,
  isHermesMissingPreviousResponseError,
  isHermesResponsesEventName,
  parseHermesResponsesEvent,
  type hermesApiConfig,
} from "@/lib/hermes-responses-stream";
import { openCodeAvailabilityProbe, openCodeLaunch } from "@/lib/opencode-bin";
import type { resolveOpenCodeCompatibility } from "@/lib/opencode-compatibility";
import {
  classifyRuntimeProcessFailure,
  evaluateCovenBackedRuntimeAvailability,
  evaluateRuntimeAvailability,
  localRuntimeLaunchError,
  missingRunnerMessage,
  RUNTIME_AVAILABILITY_ERROR_CODES,
  runtimeProcessFailure,
  type RuntimeProcessFailureReason,
} from "@/lib/runtime-availability";
import { redactSecretText, redactSecretsDeep } from "@/lib/secret-redaction";
import {
  detectBuiltinAdapterConflict,
  type BuiltinAdapterConflict,
} from "@/lib/server/adapter-conflict-heal";
import { ChatProjectLaunchError } from "@/lib/server/chat-project-launch";
import type { ChatRunHandle } from "@/lib/server/chat-stop-registry";
import { claudeApiKeyEnvironment } from "@/lib/server/claude-api-key-environment";
import {
  buildCodexAppServerPolicyKey,
  getSharedCodexAppServerPool,
  type CodexAppServerWorker,
} from "@/lib/server/codex-app-server-pool";
import {
  codexKeyBaseUrl,
  codexKeyConfigArgs,
  createCodexKeyLauncher,
} from "@/lib/server/codex-key-launcher";
import {
  buildWarmWorkerPolicyKey,
  getSharedHarnessWorkerPool,
  type WarmHarnessWorker,
} from "@/lib/server/harness-worker-pool";
import type { InferenceLaunchPlan } from "@/lib/server/inference-launch-plan";
import type { StreamEvent } from "@/lib/stream-events";
import { parseStreamJsonUsage } from "@/lib/usage-format";
import { isVaultKeyGrantedTo, loadVaultMap, resolveVaultManagedSecret } from "@/lib/vault";
import {
  hermesLaunchFailure,
  type LocalRuntimePlan,
  type SendBody,
} from "./chat-send-helpers";
import type { ChatSendLaunchFailure, ChatSendTurnResult } from "./chat-send-line-parsers";
import type { prepareCopilotChatRouting } from "./copilot-routing";

export type GrokProcessFailure = {
  exitCode: number | null;
  emittedDiagnostic: boolean;
  reason: RuntimeProcessFailureReason;
};

export interface ChatSendAttemptState {
  readonly sessionId: string | null;
  agyProcessFailed: boolean;
  codexSessionId: string | null;
  hermesResponseId: string | null;
  readonly hermesPreviousResponseId: string | null;
  readonly assistantFilter: AssistantFilter;
  assistantText: string;
  jsonBuf: string;
  readonly stdoutDecoder: StringDecoder;
  readonly claudeWriteDenied: boolean;
  claudeScopeRefused: boolean;
  claudeScopeStderr: string;
  result: ChatSendTurnResult;
  launchFailure: ChatSendLaunchFailure | null;
  covenBackedProcessFailed: boolean;
  covenBackedExitCode: number | null;
  readonly covenCompletedSuccessfulResult: boolean;
  grokProcessFailed: GrokProcessFailure | null;
  readonly toolTracker: ToolCallTracker;
  readonly runtimeAuthKind: "login" | "configuration" | null;
  resumeFailed: boolean;
  adapterConflict: BuiltinAdapterConflict | null;
  confirmedModel: string | null;
  readonly pendingHermesSessionId: string | null;
  currentChild: ReturnType<typeof spawn> | null;
  currentWarmWorker: WarmHarnessWorker | null;
  currentCodexWarmWorker: CodexAppServerWorker | null;
  codexAppServerFallbackUsed: boolean;
  currentHermesAbort: AbortController | null;
}

export interface ChatSendAttemptContext {
  state: ChatSendAttemptState;
  req: Request;
  body: Pick<SendBody, "familiarId" | "sessionId" | "permissionMode">;
  binding: { harness: string };
  existingConversation: Awaited<ReturnType<typeof loadConversation>>;
  runHandle: ChatRunHandle;
  harnessPrompt: string;
  cwd: string;
  sshRuntime: SshFamiliarRuntime | null;
  localRuntimePlan: LocalRuntimePlan | null;
  inferencePlan: InferenceLaunchPlan;
  hermesApi: ReturnType<typeof hermesApiConfig>;
  hermesDirect: boolean;
  hermesLaunchModel: string | null;
  hermesReasoningEffort: string | null | undefined;
  hermesVerbosity: string | null | undefined;
  openCodeDirect: boolean;
  openCodeCompatibility: Awaited<ReturnType<typeof resolveOpenCodeCompatibility>> | null;
  copilotStream: Awaited<ReturnType<typeof prepareCopilotChatRouting>>["spec"];
  grokDirect: boolean;
  agyDirect: boolean;
  codexDirect: boolean;
  codexDirectLaunch: ReturnType<typeof codexLaunchCommand> | null;
  codexDirectLaunchModel: string | null;
  localCodexKey: boolean;
  localClaudeKey: boolean;
  directCodexKey: boolean;
  wrappedCodexKey: boolean;
  localCodexConfigArgs: string[] | undefined;
  warmCodexAppServerEligible: boolean;
  warmCovenStreamEligible: boolean | null;
  freshNativeSessionRequired: boolean;
  claudeScopedWrite: boolean;
  claudeWriteScopeSupported: boolean;
  permissionForwardingEnabled: boolean;
  writeScopeFile: ReturnType<typeof prepareClaudeWriteScopeFile> | undefined;
  forwardModel: string | null;
  forwardSpeed: string | null;
  forwardFastMode: boolean;
  forwardPermission: string | null;
  forwardAddDirs: string[];
  forwardReasoning: string | null;
  forwardCodexSpeed: string | null;
  grantDirs: string[];
  runtimeAccessFingerprint: string;
  responseMetadata: ChatResponseMetadata;
  boundarySentinel: ReturnType<typeof createBoundarySentinel> | null;
  stderrTail: string[];
  stdoutErrTail: string[];
  stderrKeep: number;
  maxOpenCodeJsonlFrameBytes: number;
  resumeErrRe: RegExp;
  assertLaunchFoldersUnchanged: () => Promise<void>;
  armDetachKill: () => void;
  push: (incoming: StreamEvent) => void;
  pushProgress: (
    id: string,
    label: string,
    status: "running" | "done" | "notice" | "error",
    detail?: string,
    durationMs?: number,
  ) => void;
  publishRuntimeIdentity: () => void;
  announceSession: (id: string) => void;
  observeReasoning: (event: {
    id: string;
    phase: "running" | "complete" | "unavailable";
    text?: string;
    unavailableReason?: "provider-withheld";
  }) => void;
  noteCodexRefusal: (tool: {
    name: string;
    input?: unknown;
    output?: string;
    isError: boolean;
    outcome?: string;
  }) => void;
  recordRuntimeAuthKind: (kind: "login" | "configuration" | null | undefined) => void;
  recordUsageLimit: (text: unknown) => void;
  recordStdoutErrorTail: (text: string, force?: boolean) => void;
  captureHermesSessionFromStderr: (text: string, flush?: boolean) => void;
  quarantineOpenCodeProtocol: (
    label: string,
    detail: "malformed-json-event" | "oversized-jsonl-event",
  ) => void;
  handleLine: (rawLine: string) => void;
}

export function createChatSendAttemptRunner(
  ctx: ChatSendAttemptContext,
): (spawnArgs: string[], apiPrompt?: string, authorityVerified?: boolean) => Promise<void> {
  const {
    state,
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
    stderrKeep,
    maxOpenCodeJsonlFrameBytes,
    resumeErrRe,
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
  } = ctx;

  const runHermesApiAttempt = async (apiPrompt: string): Promise<void> => {
    // This is an opt-in local/API-server transport. Hermes quiet CLI output
    // is intentionally not treated as a versioned tool-event protocol.
    if (!hermesApi) return;
    const attemptStartedAt = Date.now();
    const abort = new AbortController();
    state.currentHermesAbort = abort;
    let hermesToolsSettled = false;
    const settleOpenHermesTools = (reason: string) => {
      if (hermesToolsSettled) return;
      hermesToolsSettled = true;
      for (const toolEv of state.toolTracker.failOpenCalls(reason)) {
        push({ kind: "tool_use", ...toolEv });
      }
    };
    // Endpoint paths can carry reverse-proxy credentials; never put a
    // configured URL in browser-visible progress or run-replay events.
    pushProgress("harness-start", "Starting Hermes API", "running");
    const onAbort = () => {
      // Transport loss is resumable, not a user Stop: keep consuming until
      // the shared detach deadline, exactly like a child-process attempt.
      armDetachKill();
    };
    req.signal.addEventListener("abort", onAbort, { once: true });
    // AbortSignal does not replay an already-fired event. Route setup can
    // outlive a client disconnect, so arm the shared deadline before the
    // remote request starts in that race as well.
    if (req.signal.aborted) onAbort();
    try {
      const previousResponseId = state.hermesPreviousResponseId;
      const response = await fetch(hermesResponsesUrl(hermesApi), {
        method: "POST",
        signal: abort.signal,
        // Do not let a configured server redirect prompts or bearer
        // credentials past the validated endpoint boundary.
        redirect: "error",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
          authorization: `Bearer ${hermesApi.apiKey}`,
        },
        body: JSON.stringify({
          ...(hermesLaunchModel ? { model: hermesLaunchModel } : {}),
          input: apiPrompt,
          stream: true,
          ...(hermesReasoningEffort ? { reasoning: { effort: hermesReasoningEffort } } : {}),
          ...(hermesVerbosity ? { text: { verbosity: hermesVerbosity } } : {}),
          ...(previousResponseId ? { previous_response_id: previousResponseId } : {}),
        }),
      });
      const contentType = response.headers.get("content-type") ?? "";
      if (!response.ok || !response.body || !/^text\/event-stream(?:\s*;|$)/i.test(contentType)) {
        const apiError = !response.ok && /^application\/(?:[a-z0-9.-]+\+)?json(?:\s*;|$)/i.test(contentType)
          ? await response.json().catch(() => undefined)
          : undefined;
        if (
          previousResponseId &&
          (isHermesInvalidPreviousResponseIdError(apiError) ||
            (response.status === 404 && isHermesMissingPreviousResponseError(apiError)))
        ) {
          state.resumeFailed = true;
        }
        state.result = { ...state.result, is_error: true };
        recordStdoutErrorTail(
          !response.ok
            ? `Hermes API request failed (${response.status})`
            : `Hermes API protocol error: expected text/event-stream, received ${contentType || "no content type"}`,
          true,
        );
        await response.body?.cancel().catch(() => undefined);
        return;
      }
      const reader = response.body.getReader();
      const utf8 = new TextDecoder();
      const decoder = new HermesSseDecoder();
      const hermesCallIdsByItemId = new Map<string, string>();
      const hermesCallNamesById = new Map<string, string>();
      const consume = (frame: { event: string; data: string }): boolean => {
        if (!frame.data.trim()) return false;
        if (frame.data === "[DONE]") return true;
        // Extensions commonly emit textual pings/progress. Unknown named
        // events are deliberately forward-compatible; only supported
        // protocol events must parse as JSON.
        if (frame.event && frame.event !== "message" && !isHermesResponsesEventName(frame.event)) {
          return false;
        }
        let payload: unknown;
        try {
          payload = JSON.parse(frame.data);
        } catch {
          // A malformed event can hide text or a tool transition. Do not
          // present a later terminal frame as a completed response after
          // silently discarding it.
          state.result = { ...state.result, is_error: true };
          recordStdoutErrorTail("Hermes API protocol error: malformed SSE payload", true);
          return true;
        }
        const event = parseHermesResponsesEvent(frame.event, payload);
        if (event.kind === "done" && event.model) {
          responseMetadata.runtimeIdentity = withReportedRuntimeModel(
            responseMetadata.runtimeIdentity ?? runtimeIdentityForLaunch("hermes"), event.model,
          );
          publishRuntimeIdentity();
          state.confirmedModel = responseMetadata.runtimeIdentity.model;
        }
        switch (event.kind) {
          case "session":
            state.hermesResponseId = event.id;
            if (!state.sessionId) announceSession(event.id);
            return false;
          case "reasoning":
            observeReasoning(event);
            return false;
          case "text":
            state.assistantText += event.text;
            push({ kind: "assistant_chunk", text: event.text });
            return false;
          case "tool_start": {
            const input = formatToolInputValue(redactSecretsDeep(event.input));
            if (event.itemId) hermesCallIdsByItemId.set(event.itemId, event.id);
            hermesCallNamesById.set(event.id, event.name);
            boundarySentinel?.observe(event.name, input ?? "");
            const toolEv = event.executionObserved
              ? state.toolTracker.envelopeToolStart(event.id, event.name, input, state.assistantText.length)
              : state.toolTracker.envelopeToolUse(event.id, event.name, input, state.assistantText.length);
            if (toolEv) push({ kind: "tool_use", ...toolEv });
            else if (input !== undefined) {
              // Hermes progress can announce a call before the canonical
              // Responses item. Keep the same bubble id but replace its
              // preliminary input when the canonical item is complete.
              const updated = state.toolTracker.envelopeToolInput(event.id, input);
              if (updated) push({ kind: "tool_use", ...updated });
            }
            // The Responses output may precede its function-call item.
            // Keep the first result and settle it under the announced ID.
            const reorderedEnd = state.toolTracker.consumePendingEnvelopeResult(event.id);
            if (reorderedEnd) push({ kind: "tool_use", ...reorderedEnd });
            return false;
          }
          case "tool_input": {
            // A credential may be split across any delta boundary. Only
            // complete argument snapshots may enter SSE, replay, or history.
            if (!event.isFinal) return false;
            const id = event.id ?? (event.itemId ? hermesCallIdsByItemId.get(event.itemId) : undefined);
            if (!id) return false;
            const next = event.input;
            // Standard Responses calls often arrive with empty arguments
            // and stream their actual path-bearing input afterward. Check
            // the assembled final value at the same runtime boundary as
            // the initial tool announcement.
            const name = hermesCallNamesById.get(id);
            if (name) boundarySentinel?.observe(name, next);
            const toolEv = state.toolTracker.envelopeToolInput(id, formatToolInputValue(redactSecretText(next)));
            if (toolEv) push({ kind: "tool_use", ...toolEv });
            return false;
          }
          case "tool_end": {
            const safeOutput = redactSecretsDeep(event.output);
            // Unknown content blocks must stay withheld; serializing the
            // original value would bypass the shared result decoder.
            const rawOutput = flattenToolResultContent(safeOutput);
            const output = rawOutput === undefined ? undefined : redactSecretText(rawOutput);
            const toolEv = state.toolTracker.envelopeToolResult(event.id, output, event.isError, event.outcome);
            if (toolEv) push({ kind: "tool_use", ...toolEv });
            return false;
          }
          case "done":
            if (event.id) {
              state.hermesResponseId = event.id;
              if (!state.sessionId) announceSession(event.id);
            }
            state.result = { ...state.result, is_error: event.isError };
            if (event.isError) recordStdoutErrorTail("Hermes API stream failed", true);
            if (event.isError && previousResponseId && event.invalidPreviousResponseId) state.resumeFailed = true;
            return true;
          case "error":
            state.result = { ...state.result, is_error: true };
            if (previousResponseId && event.invalidPreviousResponseId) state.resumeFailed = true;
            recordStdoutErrorTail("Hermes API stream failed", true);
            return true;
          case "ignore":
            return false;
        }
      };
      try {
        let terminal = false;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          for (const frame of decoder.push(utf8.decode(value, { stream: true }))) {
            terminal = consume(frame) || terminal;
            if (terminal) break;
          }
          if (terminal) {
            await reader.cancel();
            break;
          }
        }
        if (!terminal) {
          for (const frame of decoder.push(utf8.decode())) {
            terminal = consume(frame) || terminal;
            if (terminal) break;
          }
        }
        if (!terminal) {
          for (const frame of decoder.finish()) {
            terminal = consume(frame) || terminal;
            if (terminal) break;
          }
        }
        if (!terminal && !abort.signal.aborted) {
          // EOF without an explicit protocol terminal means a proxy or
          // server cut the response short. Preserve any partial text for
          // diagnostics, but never present or persist it as a completed
          // model turn.
          state.result = { ...state.result, is_error: true };
          recordStdoutErrorTail("Hermes API stream ended before a terminal event", true);
        }
      } finally {
        reader.releaseLock();
      }
    } catch {
      if (abort.signal.aborted) {
        // A detach deadline aborts the fetch just like a child kill. It
        // never received a protocol terminal, so do not persist partial
        // output as a resumable completed turn. Explicit Stop follows the
        // cancellation path below and remains intentionally non-error.
        if (!runHandle.stopRequested) {
          state.result = { ...state.result, is_error: true };
          recordStdoutErrorTail("Hermes API stream aborted after client disconnect", true);
        }
      } else {
        state.result = { ...state.result, is_error: true };
        recordStdoutErrorTail("Hermes API request failed", true);
      }
    } finally {
      settleOpenHermesTools(
        abort.signal.aborted
          ? "[tool outcome unknown after the Hermes stream was cancelled]"
          : "[tool did not settle before the Hermes stream ended]",
      );
      req.signal.removeEventListener("abort", onAbort);
      if (state.currentHermesAbort === abort) state.currentHermesAbort = null;
      state.result.duration_ms = Date.now() - attemptStartedAt;
      pushProgress(
        "harness-start",
        state.result.is_error ? "Hermes API stream failed" : "Hermes API stream finished",
        state.result.is_error ? "error" : "done",
        undefined,
        state.result.duration_ms,
      );
    }
  };

  const runAttempt = async (spawnArgs: string[], apiPrompt = harnessPrompt, authorityVerified = false): Promise<void> => {
    if (runHandle.stopRequested) return;
    try {
      await assertLaunchFoldersUnchanged();
    } catch (error) {
      if (!(error instanceof ChatProjectLaunchError)) throw error;
      state.launchFailure = { code: error.code, message: error.message };
      state.result.is_error = true;
      pushProgress("project-root", "Project folder changed", "error", error.message);
      push({ kind: "error", code: error.code, message: error.message, harness: binding.harness });
      return;
    }
    if (hermesApi) return runHermesApiAttempt(apiPrompt);
    // These files decide what a launch may write and what it starts outside
    // the sandbox. A retry reuses them, so each attempt checks them first,
    // then re-enters above so a Stop during the check still prevents the launch.
    if (writeScopeFile && !authorityVerified) {
      return writeScopeFile.assertIntact().then(
        () => runAttempt(spawnArgs, apiPrompt, true),
        () => {
          if (runHandle.stopRequested) return;
          console.warn("Refused a launch: this turn's write access files changed or went missing.");
          const failure = { code: "runtime_write_scope_unavailable",
            message: "Cave could not verify this familiar's write access files, so the run did not start. Retry, and restart Cave if this continues." };
          state.launchFailure = failure;
          state.result.is_error = true;
          pushProgress("runtime-write-scope", "Project write access unavailable", "error", failure.message);
          push({ kind: "error", ...failure, harness: binding.harness });
        },
      );
    }
    return new Promise((resolve) => {
      const attemptStartedAt = Date.now();
      let discardingOpenCodeFrame = false;
      let claudeInnerLaunchMissing = false;
      pushProgress(
        "harness-start",
        `Starting ${binding.harness}`,
        "running",
        sshRuntime
          ? `${sshRuntime.host}:${sshRuntime.cwd}`
          // OpenCode compatibility diagnostics must not expose a local
          // workspace path. Other harnesses retain their existing launch
          // location detail.
          : openCodeDirect ? undefined : cwd,
      );
      const reportLaunchFailure = (err: NodeJS.ErrnoException) => {
        if (err instanceof ChatProjectLaunchError) {
          state.result.is_error = true;
          const { code, message } = err;
          state.launchFailure = { code, message };
          push({ kind: "error", code, message });
          return;
        }
        let localLaunchError: { code: string; message: string } = localRuntimeLaunchError(
          localRuntimePlan?.runner ?? "coven",
          err.code,
        );
        if (hermesDirect) localLaunchError = hermesLaunchFailure(localRuntimePlan ?? undefined);
        const openCodeWindowsOuterLaunchFailure =
          openCodeDirect && process.platform === "win32" && err.code === "ENOENT";
        const openCodeCommandMissing =
          openCodeDirect && !openCodeWindowsOuterLaunchFailure && err.code === "ENOENT";
        const launchError = sshRuntime
          ? err.code === "ENOENT"
            ? "ssh CLI not found on PATH. Install OpenSSH or run this familiar locally."
            : err.message
          : openCodeWindowsOuterLaunchFailure
            ? "OpenCode failed to start. Check its installation and try again."
            : openCodeCommandMissing
              ? missingRunnerMessage("opencode")
              : localLaunchError.message;
        const launchCode =
          !sshRuntime && err.code === "ENOENT" && binding.harness === "claude"
            ? RUNTIME_AVAILABILITY_ERROR_CODES.coven_missing
            : openCodeCommandMissing
              ? "runtime_missing"
              : openCodeWindowsOuterLaunchFailure
                ? "runtime_launch_failed"
                : localLaunchError.code;
        state.result.is_error = true;
        state.launchFailure ??= {
          code: sshRuntime ? err.code ?? "runtime_launch_failed" : launchCode,
          message: launchError,
        };
        pushProgress(
          "harness-start",
          `${binding.harness} failed to start`,
          "error",
          launchError,
          Date.now() - attemptStartedAt,
        );
        push({
          kind: "error",
          ...(sshRuntime ? (err.code ? { code: err.code } : {}) : { code: state.launchFailure.code }),
          message: launchError,
        });
      };
      let handledByWarmWorker = false;
      let child:
        | ChildProcessWithoutNullStreams
        | ChildProcessByStdio<null, Readable, Readable>
        | null = null;
      try {
        child = sshRuntime
        ? (() => {
            const sshArgs = spawnArgs;
            return spawn("ssh", sshArgs, {
              windowsHide: true,
              stdio: ["ignore", "pipe", "pipe"],
              env: harnessSpawnEnv(body.familiarId),
            });
          })()
        : (() => {
            const localPlan = localRuntimePlan;
            if (!localPlan) {
              const message =
                "Could not prepare the local runtime launch before starting it, so this turn was not run. Try again.";
              state.launchFailure = { code: "runtime_probe_failed", message };
              state.result.is_error = true;
              pushProgress(
                "harness-start",
                `${binding.harness} failed to start`,
                "error",
                message,
                Date.now() - attemptStartedAt,
              );
              push({ kind: "error", code: "runtime_probe_failed", message });
              return null;
            }
            // Regenerate OpenCode's canonical direct command and fixed
            // target args with the per-attempt argv; the early plan's
            // environment is reused.
            const openCodeLaunchCommand = openCodeDirect
              ? openCodeLaunch(spawnArgs, process.platform, localPlan.env)
              : null;
            // Preserve the early no-spawn decision. Ready plans receive a
            // second passive check immediately before spawn so a removed
            // binary cannot drift into the empty-output/auth diagnostic.
            const availability =
              localPlan.availability.state === "ready"
                ? binding.harness === "claude"
                  ? evaluateCovenBackedRuntimeAvailability({
                      runner: "claude",
                      covenCommand: localPlan.command,
                      env: localPlan.env,
                      unresolvedCovenWindowsShim:
                        localPlan.unresolvedWindowsShim === true,
                      requiredCovenFiles: localPlan.requiredFiles,
                    })
                  : evaluateRuntimeAvailability(
                      openCodeLaunchCommand
                        ? openCodeAvailabilityProbe(
                            openCodeLaunchCommand,
                            localPlan.env,
                          )
                        : {
                            runner: localPlan.runner,
                            command: localPlan.command,
                            env: localPlan.env,
                            requiredFiles: localPlan.requiredFiles,
                            unresolvedWindowsShim:
                              localPlan.unresolvedWindowsShim === true,
                            cwd: localPlan.cwd,
                          },
                    )
                : localPlan.availability;
            if (availability.state !== "ready") {
              state.launchFailure = { code: availability.code, message: availability.message };
              state.result.is_error = true;
              pushProgress(
                "harness-start",
                `${binding.harness} failed to start`,
                "error",
                availability.message,
                Date.now() - attemptStartedAt,
              );
              push({ kind: "error", code: availability.code, message: availability.message });
              return null;
            }
            if (claudeScopedWrite && !claudeWriteScopeSupported) {
              state.launchFailure = { code: "scoped_write_unavailable",
                ...claudeBuildUnavailable({ permissionForwarding: permissionForwardingEnabled, onMac: process.platform === "darwin" }) };
              state.result.is_error = true;
              pushProgress("harness-start", "Scoped writes unavailable", "error", state.launchFailure.message);
              push({ kind: "error", ...state.launchFailure, harness: binding.harness });
              return null;
            }
            const command = openCodeLaunchCommand
              ?? {
                command: localPlan.command,
                args: [...localPlan.fixedArgs, ...spawnArgs],
              };
            let launcher: ReturnType<typeof createCodexKeyLauncher> | undefined;
            try {
              let launchEnv = localPlan.env;
              if (inferencePlan.route.id === `native:pinned:${binding.harness}`) {
                // Vault also supplies granted variables to ordinary harness launches.
                // An explicit runtime sign-in must leave credential selection to
                // the saved runtime account when both sources are present.
                launchEnv = { ...localPlan.env };
                if (binding.harness === "codex") {
                  delete launchEnv.CODEX_API_KEY;
                  delete launchEnv.OPENAI_API_KEY;
                } else if (binding.harness === "claude") {
                  delete launchEnv.ANTHROPIC_API_KEY;
                }
              }
              if (localCodexKey || localClaudeKey) {
                if (localPlan.runner !== (directCodexKey ? "codex" : "coven")) {
                  state.launchFailure = { code: "inference_route_unavailable", message: "The selected API key is unavailable on this runtime." };
                  state.result.is_error = true;
                  push({ kind: "error", ...state.launchFailure, harness: binding.harness });
                  return null;
                }
                const vaultKey = localCodexKey ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY";
                const entry = loadVaultMap(true)[vaultKey];
                const key = entry && isVaultKeyGrantedTo(entry, body.familiarId)
                  ? resolveVaultManagedSecret(vaultKey, entry)?.trim()
                  : undefined;
                if (!key) {
                  state.launchFailure = {
                    code: "harness_auth_configuration_required",
                    message: "Set the selected API key in Vault and grant this familiar access before retrying.",
                  };
                  state.result.is_error = true;
                  push({ kind: "error", ...state.launchFailure, harness: binding.harness });
                  return null;
                }
                if (localCodexKey) {
                  launchEnv = {
                    ...localPlan.env,
                    CODEX_API_KEY: key,
                    OPENAI_BASE_URL: codexKeyBaseUrl,
                  };
                  if (wrappedCodexKey && codexDirectLaunch) {
                    launcher = createCodexKeyLauncher(codexDirectLaunch.command, codexDirectLaunch.fixedArgs);
                    launchEnv.PATH = launcher.directory + ":" + (launchEnv.PATH ?? "");
                  } else {
                    command.args = [...localPlan.fixedArgs, ...codexKeyConfigArgs, ...spawnArgs];
                  }
                } else {
                  launchEnv = claudeApiKeyEnvironment(localPlan.env, key);
                }
              }
              const spawnOptions = {
                // Spawn IN the familiar's workspace when no project root was
                // supplied, so coven's project-root resolver picks that dir as
                // root and Codex/Claude pick up AGENTS.md / SOUL.md / IDENTITY.md
                // from the familiar's home. When a project root IS supplied,
                // honor that instead.
                cwd: localPlan.cwd ?? cwd,
                env: launchEnv,
                shell: false,
                // The sidecar runs without a console (CREATE_NO_WINDOW), so
                // a console-subsystem child would be given a fresh, visible
                // one. Every research familiar step spawns through here.
                windowsHide: true,
              } as const;
              if (warmCodexAppServerEligible && !state.codexAppServerFallbackUsed && codexDirect) {
                handledByWarmWorker = true;
                const pool = getSharedCodexAppServerPool();
                const configArgs = [
                  ...(localCodexKey && !wrappedCodexKey ? codexKeyConfigArgs : []),
                  ...(localCodexConfigArgs ?? []),
                ];
                const permissionMode: "read" | "full" = body.permissionMode === "read" ? "read" : "full";
                const policyKey = buildCodexAppServerPolicyKey({
                  harness: binding.harness,
                  familiarId: body.familiarId,
                  cwd: spawnOptions.cwd,
                  command: localPlan.command,
                  fixedArgs: localPlan.fixedArgs,
                  configArgs,
                  permissionMode,
                  grantDirs,
                  runtimeAccessFingerprint,
                  env: launchEnv,
                });
                const resumeThreadId =
                  spawnArgs[0] === "exec" && spawnArgs[1] === "resume" && typeof spawnArgs[2] === "string"
                    ? spawnArgs[2]
                    : null;
                const conversationKeys = [
                  body.sessionId,
                  existingConversation?.harnessSessionId,
                  state.codexSessionId,
                  state.sessionId,
                ];
                if (freshNativeSessionRequired || !resumeThreadId) {
                  pool.evictKeys(conversationKeys, false);
                }
                const turnParams = {
                  prompt: apiPrompt,
                  resumeThreadId,
                  cwd: spawnOptions.cwd,
                  model: codexDirectLaunchModel ?? null,
                  effort: forwardReasoning ?? null,
                  serviceTier: forwardCodexSpeed,
                  readOnly: permissionMode === "read",
                  grantDirs,
                };
                const handleCodexWarmStderr = (data: Buffer) => {
                  const text = stripAnsi(data.toString("utf8"));
                  if (resumeErrRe.test(text)) state.resumeFailed = true;
                  for (const line of text.split(/\r?\n/)) {
                    const trimmed = line.trim();
                    if (!trimmed) continue;
                    recordRuntimeAuthKind(parseHarnessAuthFailure(trimmed, binding.harness)?.kind);
                    recordUsageLimit(trimmed);
                    stderrTail.push(trimmed);
                    if (stderrTail.length > stderrKeep) stderrTail.shift();
                  }
                };
                const turnCallbacks = {
                  onSession: (threadId: string) => {
                    state.codexSessionId = threadId;
                    if (!state.sessionId) announceSession(threadId);
                  },
                  onTextDelta: (delta: string) => {
                    state.assistantText += delta;
                    push({ kind: "assistant_chunk", text: delta });
                  },
                  onReasoning: (event: { id: string; phase: "running" | "complete"; text: string }) => {
                    observeReasoning(event);
                  },
                  onToolStart: (event: { id: string; name: string; input: unknown }) => {
                    boundarySentinel?.observe(event.name, event.input);
                    const input = formatToolInputValue(event.input);
                    const started = state.toolTracker.envelopeToolStart(event.id, event.name, input, state.assistantText.length);
                    if (started) push({ kind: "tool_use", ...started });
                    else {
                      const updated = state.toolTracker.envelopeToolInput(event.id, input);
                      if (updated) push({ kind: "tool_use", ...updated });
                    }
                    const reorderedEnd = state.toolTracker.consumePendingEnvelopeResult(event.id);
                    if (reorderedEnd) push({ kind: "tool_use", ...reorderedEnd });
                  },
                  onToolEnd: (event: { id: string; name: string; input: unknown; output?: string; isError: boolean; outcome?: "rejected" }) => {
                    boundarySentinel?.observe(event.name, event.input);
                    const started = state.toolTracker.envelopeToolUse(
                      event.id,
                      event.name,
                      formatToolInputValue(event.input),
                      state.assistantText.length,
                    );
                    if (started) push({ kind: "tool_use", ...started });
                    const ended = state.toolTracker.envelopeToolResult(event.id, event.output, event.isError, event.outcome);
                    if (ended) push({ kind: "tool_use", ...ended });
                    noteCodexRefusal(event);
                  },
                  onUsage: (usage: { input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number }) => {
                    state.result = { ...state.result, usage: parseStreamJsonUsage(usage) };
                  },
                  onFailure: (message: string) => {
                    if (resumeErrRe.test(message)) state.resumeFailed = true;
                    recordRuntimeAuthKind(parseHarnessAuthFailure(message, binding.harness)?.kind);
                    recordUsageLimit(message);
                    state.result = { ...state.result, is_error: true };
                    recordStdoutErrorTail("Codex reported a failure event", true);
                  },
                  onStderr: handleCodexWarmStderr,
                };
                const onCodexAbort = () => {
                  armDetachKill();
                };
                req.signal.addEventListener("abort", onCodexAbort, { once: true });
                void (async () => {
                  let fallBackToExec = false;
                  try {
                    let worker: CodexAppServerWorker | null = null;
                    if (!freshNativeSessionRequired && resumeThreadId) {
                      worker = pool.checkout(conversationKeys, policyKey);
                    }
                    if (worker) {
                      state.currentCodexWarmWorker = worker;
                      state.currentChild = worker.child;
                      const warmOutcome = await worker.runTurn(turnParams, turnCallbacks);
                      if (!warmOutcome.completed && !warmOutcome.receivedAnyOutput && !runHandle.stopRequested) {
                        pool.destroy(worker, true);
                        if (state.currentCodexWarmWorker === worker) state.currentCodexWarmWorker = null;
                        if (state.currentChild === worker.child) state.currentChild = null;
                        worker = null;
                      } else {
                        if (warmOutcome.durationMs !== undefined) state.result.duration_ms = warmOutcome.durationMs;
                        if (warmOutcome.completed && !state.result.is_error && !runHandle.stopRequested && !state.resumeFailed && !worker.isClosed) {
                          pool.park(worker, [body.sessionId, state.codexSessionId, state.sessionId, existingConversation?.harnessSessionId]);
                          pushProgress("harness-start", `${binding.harness} warm turn finished`, "done", undefined, Date.now() - attemptStartedAt);
                        } else {
                          if (!warmOutcome.completed && !runHandle.stopRequested) state.result = { ...state.result, is_error: true };
                          pool.destroy(worker, true);
                          pushProgress("harness-start", `${binding.harness} exited`, "done", undefined, Date.now() - attemptStartedAt);
                        }
                        if (state.currentCodexWarmWorker === worker) state.currentCodexWarmWorker = null;
                        if (state.currentChild === worker.child) state.currentChild = null;
                        return;
                      }
                    }

                    // Cold miss: spawn a persistent `codex app-server --stdio` worker.
                    let freshWorker: CodexAppServerWorker;
                    try {
                      freshWorker = pool.spawnWorker({
                        command: localPlan.command,
                        fixedArgs: localPlan.fixedArgs,
                        configArgs,
                        cwd: spawnOptions.cwd,
                        env: launchEnv,
                        policyKey,
                        launcherCleanup: launcher?.cleanup,
                      });
                    } catch {
                      launcher?.cleanup();
                      fallBackToExec = true;
                      return;
                    }
                    state.currentCodexWarmWorker = freshWorker;
                    state.currentChild = freshWorker.child;
                    const coldOutcome = await freshWorker.runTurn(turnParams, turnCallbacks);
                    if (!coldOutcome.completed && !coldOutcome.receivedAnyOutput && !runHandle.stopRequested && !state.resumeFailed) {
                      // Fail-closed: if app-server init/RPC failed before emitting
                      // any output, transparently fall back to `codex exec --json`.
                      pool.destroy(freshWorker, true);
                      if (state.currentCodexWarmWorker === freshWorker) state.currentCodexWarmWorker = null;
                      if (state.currentChild === freshWorker.child) state.currentChild = null;
                      fallBackToExec = true;
                      return;
                    }
                    if (coldOutcome.durationMs !== undefined) state.result.duration_ms = coldOutcome.durationMs;
                    if (
                      coldOutcome.completed &&
                      !state.result.is_error &&
                      !runHandle.stopRequested &&
                      !state.resumeFailed &&
                      !freshWorker.isClosed &&
                      Boolean(body.sessionId || state.codexSessionId || state.sessionId || existingConversation?.harnessSessionId)
                    ) {
                      pool.park(freshWorker, [body.sessionId, state.codexSessionId, state.sessionId, existingConversation?.harnessSessionId]);
                    } else {
                      if (!coldOutcome.completed && !runHandle.stopRequested) state.result = { ...state.result, is_error: true };
                      pool.destroy(freshWorker, true);
                    }
                    pushProgress("harness-start", `${binding.harness} exited`, "done", undefined, Date.now() - attemptStartedAt);
                    if (state.currentCodexWarmWorker === freshWorker) state.currentCodexWarmWorker = null;
                    if (state.currentChild === freshWorker.child) state.currentChild = null;
                  } finally {
                    req.signal.removeEventListener("abort", onCodexAbort);
                    if (fallBackToExec) {
                      state.codexAppServerFallbackUsed = true;
                      void runAttempt(spawnArgs, apiPrompt, true).then(resolve, resolve);
                    } else {
                      resolve();
                    }
                  }
                })();
                return null;
              }
              if (warmCovenStreamEligible && !openCodeDirect) {
                handledByWarmWorker = true;
                const pool = getSharedHarnessWorkerPool();
                const policyKey = buildWarmWorkerPolicyKey({
                  harness: binding.harness,
                  familiarId: body.familiarId,
                  cwd: spawnOptions.cwd,
                  command: localPlan.command,
                  fixedArgs: localPlan.fixedArgs,
                  model: forwardModel ?? null,
                  speed: forwardSpeed ?? null,
                  fastMode: forwardFastMode,
                  permission: forwardPermission ?? null,
                  runtimeAccessFingerprint,
                  addDirs: forwardAddDirs,
                  writeScopeDigest: writeScopeFile?.digest ?? null,
                  env: launchEnv,
                });
                const conversationKeys = [
                  body.sessionId,
                  existingConversation?.harnessSessionId,
                  state.sessionId,
                ];
                if (freshNativeSessionRequired || !spawnArgs.includes("--continue")) {
                  pool.evictKeys(conversationKeys, false);
                }
                const warmArgs = (() => {
                  if (command.args.includes("--stream-json-input")) return [...command.args];
                  const idx = command.args.indexOf("--stream-json");
                  return idx < 0
                    ? [...command.args]
                    : [...command.args.slice(0, idx + 1), "--stream-json-input", ...command.args.slice(idx + 1)];
                })();
                const handleWarmStderr = (data: Buffer) => {
                  const text = stripAnsi(data.toString("utf8"));
                  if (writeScopeFile && !state.claudeScopeRefused) {
                    state.claudeScopeStderr = (state.claudeScopeStderr + text).slice(-8192);
                    const refusal = claudeWriteScopeRefusal(state.claudeScopeStderr);
                    if (refusal) {
                      state.claudeScopeRefused = true;
                      state.launchFailure = refusal;
                      state.result.is_error = true;
                      pushProgress("runtime-write-scope", "Project write access unavailable", "error", refusal.message);
                      push({ kind: "error", ...refusal, harness: binding.harness });
                    }
                  }
                  if (resumeErrRe.test(text)) state.resumeFailed = true;
                  if (!state.adapterConflict) state.adapterConflict = detectBuiltinAdapterConflict(text);
                  for (const line of text.split(/\r?\n/)) {
                    const trimmed = line.trim();
                    if (!trimmed) continue;
                    recordRuntimeAuthKind(parseHarnessAuthFailure(trimmed, binding.harness)?.kind);
                    recordUsageLimit(trimmed);
                    if (/(?:spawn\s+claude\s+ENOENT|claude:\s*command not found|command not found:\s*claude)/i.test(trimmed)) {
                      claudeInnerLaunchMissing = true;
                    }
                  }
                };
                const onWarmAbort = () => {
                  armDetachKill();
                };
                req.signal.addEventListener("abort", onWarmAbort, { once: true });
                void (async () => {
                  try {
                    let reused = false;
                    let worker: WarmHarnessWorker | null = null;
                    if (!freshNativeSessionRequired && spawnArgs.includes("--continue")) {
                      worker = pool.checkout(conversationKeys, policyKey);
                      if (worker) reused = true;
                    }
                    if (worker) {
                      state.currentWarmWorker = worker;
                      state.currentChild = worker.child;
                      const warmOutcome = await worker.runTurn(apiPrompt, {
                        onLine: handleLine,
                        onStderr: handleWarmStderr,
                      });
                      if (!warmOutcome.completed && !warmOutcome.receivedAnyOutput && !runHandle.stopRequested) {
                        // Dead/broken parked worker produced no output — transparently
                        // evict and fall through to a fresh cold worker spawn below.
                        pool.destroy(worker, true);
                        if (state.currentWarmWorker === worker) state.currentWarmWorker = null;
                        if (state.currentChild === worker.child) state.currentChild = null;
                        worker = null;
                        reused = false;
                      } else {
                        const tail = state.assistantFilter.flush();
                        if (tail) {
                          state.assistantText += tail;
                          push({ kind: "assistant_chunk", text: tail });
                        }
                        if (
                          warmOutcome.completed &&
                          !state.result.is_error &&
                          !runHandle.stopRequested &&
                          !state.claudeWriteDenied &&
                          !state.claudeScopeRefused &&
                          !state.resumeFailed &&
                          !worker.isClosed
                        ) {
                          pool.park(worker, [body.sessionId, state.sessionId, existingConversation?.harnessSessionId]);
                          pushProgress("harness-start", `${binding.harness} warm turn finished`, "done", undefined, Date.now() - attemptStartedAt);
                        } else {
                          if (binding.harness === "claude" && claudeInnerLaunchMissing) {
                            const message = missingRunnerMessage("claude");
                            state.result = { ...state.result, is_error: true };
                            state.launchFailure ??= { code: RUNTIME_AVAILABILITY_ERROR_CODES.claude_missing, message };
                            push({ kind: "error", code: RUNTIME_AVAILABILITY_ERROR_CODES.claude_missing, message });
                          }
                          state.covenBackedProcessFailed ||=
                            !runHandle.stopRequested &&
                            !state.covenCompletedSuccessfulResult &&
                            typeof warmOutcome.exitCode === "number" &&
                            warmOutcome.exitCode !== 0;
                          if (state.covenBackedProcessFailed && typeof warmOutcome.exitCode === "number" && warmOutcome.exitCode !== 0) {
                            state.covenBackedExitCode = warmOutcome.exitCode;
                          }
                          if (state.covenBackedProcessFailed) state.result = { ...state.result, is_error: true };
                          pool.destroy(worker, true);
                          pushProgress("harness-start", `${binding.harness} exited`, "done", undefined, Date.now() - attemptStartedAt);
                        }
                        if (state.currentWarmWorker === worker) state.currentWarmWorker = null;
                        if (state.currentChild === worker.child) state.currentChild = null;
                        return;
                      }
                    }

                    // Cold miss (Turn 1, policy changed, or dead warm worker fallback):
                    // spawn a persistent stream-json-input worker and park it if healthy.
                    let freshWorker: WarmHarnessWorker;
                    try {
                      freshWorker = pool.spawnWorker({
                        command: command.command,
                        args: warmArgs,
                        cwd: spawnOptions.cwd,
                        env: launchEnv,
                        policyKey,
                        launcherCleanup: launcher?.cleanup,
                      });
                    } catch (err) {
                      launcher?.cleanup();
                      reportLaunchFailure(err as NodeJS.ErrnoException);
                      return;
                    }
                    state.currentWarmWorker = freshWorker;
                    state.currentChild = freshWorker.child;
                    const coldOutcome = await freshWorker.runTurn(apiPrompt, {
                      onLine: handleLine,
                      onStderr: handleWarmStderr,
                    });
                    if (coldOutcome.launchError && !coldOutcome.receivedAnyOutput) {
                      pool.destroy(freshWorker, true);
                      reportLaunchFailure(coldOutcome.launchError);
                    } else {
                      const tail = state.assistantFilter.flush();
                      if (tail) {
                        state.assistantText += tail;
                        push({ kind: "assistant_chunk", text: tail });
                      }
                      if (binding.harness === "claude" && claudeInnerLaunchMissing) {
                        const message = missingRunnerMessage("claude");
                        state.result = { ...state.result, is_error: true };
                        state.launchFailure ??= { code: RUNTIME_AVAILABILITY_ERROR_CODES.claude_missing, message };
                        push({ kind: "error", code: RUNTIME_AVAILABILITY_ERROR_CODES.claude_missing, message });
                      }
                      state.covenBackedProcessFailed ||=
                        !runHandle.stopRequested &&
                        !state.covenCompletedSuccessfulResult &&
                        typeof coldOutcome.exitCode === "number" &&
                        coldOutcome.exitCode !== 0;
                      if (state.covenBackedProcessFailed && typeof coldOutcome.exitCode === "number" && coldOutcome.exitCode !== 0) {
                        state.covenBackedExitCode = coldOutcome.exitCode;
                      }
                      if (state.covenBackedProcessFailed) state.result = { ...state.result, is_error: true };
                      const canPark =
                        !reused &&
                        coldOutcome.completed &&
                        !state.result.is_error &&
                        !runHandle.stopRequested &&
                        !state.claudeWriteDenied &&
                        !state.claudeScopeRefused &&
                        !state.resumeFailed &&
                        !freshWorker.isClosed &&
                        Boolean(body.sessionId || state.sessionId);
                      if (canPark) {
                        pool.park(freshWorker, [body.sessionId, state.sessionId]);
                      } else {
                        pool.destroy(freshWorker, true);
                      }
                      pushProgress("harness-start", `${binding.harness} exited`, "done", undefined, Date.now() - attemptStartedAt);
                    }
                    if (state.currentWarmWorker === freshWorker) state.currentWarmWorker = null;
                    if (state.currentChild === freshWorker.child) state.currentChild = null;
                  } finally {
                    req.signal.removeEventListener("abort", onWarmAbort);
                    resolve();
                  }
                })();
                return null;
              }
              if (openCodeDirect) {
                const child = spawn(/* turbopackIgnore: true */ command.command, command.args, {
                  ...spawnOptions,
                  stdio: ["pipe", "pipe", "pipe"],
                });
                if (launcher) child.once("close", launcher.cleanup);
                // Always observe stdin errors: a fast child exit can close
                // the pipe while a large prompt is still being written.
                // Keep diagnostics fixed and value-free so prompt contents
                // and local paths never leak into the transcript.
                child.stdin.on("error", () => {
                  state.result = { ...state.result, is_error: true };
                  recordStdoutErrorTail("OpenCode prompt input failed", true);
                });
                child.stdin.end(apiPrompt, "utf8");
                return child;
              }
              const spawned = spawn(/* turbopackIgnore: true */ command.command, command.args, {
                ...spawnOptions,
                stdio: ["ignore", "pipe", "pipe"],
              });
              if (launcher) spawned.once("close", launcher.cleanup);
              return spawned;
            } catch (error) {
              launcher?.cleanup();
              reportLaunchFailure(error as NodeJS.ErrnoException);
              return null;
            }
          })();
      } catch (error) {
        // A plan can pass passive preflight yet still throw synchronously
        // during spawn (notably invalid Windows executables).
        reportLaunchFailure(error as NodeJS.ErrnoException);
        resolve();
        return;
      }

      if (handledByWarmWorker) {
        return;
      }
      if (!child) {
        resolve();
        return;
      }

      state.currentChild = child;
      let childLaunchFailed = false;
      const onAbort = () => {
        // Transport drop, not Stop — arm the detach cap and let the turn
        // finish. Deliberate stops kill through the registry instead.
        armDetachKill();
      };
      req.signal.addEventListener("abort", onAbort, { once: true });

      // Child-process chunks are arbitrary bytes, not UTF-8 character
      // boundaries. Preserve a split code point until its remaining bytes
      // arrive so JSONL text/tool payloads cannot silently gain U+FFFD.
      const openCodeStdoutDecoder = openCodeDirect ? new StringDecoder("utf8") : null;
      const hermesStdout = hermesDirect ? [] as Buffer[] : null;
      const handleStdoutChunk = (decodedChunk: string) => {
        let chunk = decodedChunk;
        // Once an unterminated frame crosses the cap, discard through its
        // newline before looking for another frame. Parsing its tail could
        // turn provider data into a misleading compatibility event.
        if (discardingOpenCodeFrame) {
          const newline = chunk.indexOf("\n");
          if (newline < 0) return;
          discardingOpenCodeFrame = false;
          chunk = chunk.slice(newline + 1);
        }
        state.jsonBuf += chunk;
        let idx;
        while ((idx = state.jsonBuf.indexOf("\n")) >= 0) {
          const line = state.jsonBuf.slice(0, idx);
          state.jsonBuf = state.jsonBuf.slice(idx + 1);
          if (
            openCodeDirect
            && openCodeCompatibility?.mode === "structured"
            && Buffer.byteLength(line, "utf8") > maxOpenCodeJsonlFrameBytes
          ) {
            quarantineOpenCodeProtocol(
              "OpenCode sent an oversized event; future turns will use safe plain chat until a compatible schema is available",
              "oversized-jsonl-event",
            );
            continue;
          }
          handleLine(line);
        }
        // Plain compatibility mode is ordinary assistant text, not a
        // JSONL control frame. Flush a long partial line in bounded
        // chunks so a hostile/no-newline client cannot retain it forever.
        if (
          openCodeDirect
          && openCodeCompatibility?.mode === "plain"
          && Buffer.byteLength(state.jsonBuf, "utf8") > maxOpenCodeJsonlFrameBytes
        ) {
          const plainChunk = state.jsonBuf;
          state.jsonBuf = "";
          handleLine(plainChunk);
        }
        if (
          openCodeDirect
          && openCodeCompatibility?.mode === "structured"
          && Buffer.byteLength(state.jsonBuf, "utf8") > maxOpenCodeJsonlFrameBytes
        ) {
          state.jsonBuf = "";
          discardingOpenCodeFrame = true;
          quarantineOpenCodeProtocol(
            "OpenCode sent an oversized event; future turns will use safe plain chat until a compatible schema is available",
            "oversized-jsonl-event",
          );
        }
      };

      child.stdout.on("data", (data: Buffer) => {
        if (hermesStdout) {
          hermesStdout.push(data);
          return;
        }
        const chunk = openCodeStdoutDecoder ? openCodeStdoutDecoder.write(data) : state.stdoutDecoder.write(data);
        if (chunk) handleStdoutChunk(chunk);
      });

      child.stderr.on("data", (data: Buffer) => {
        const text = stripAnsi(data.toString("utf8"));
        if (writeScopeFile && !state.claudeScopeRefused) {
          state.claudeScopeStderr = (state.claudeScopeStderr + text).slice(-8192);
          const refusal = claudeWriteScopeRefusal(state.claudeScopeStderr);
          if (refusal) {
            state.claudeScopeRefused = true;
            state.launchFailure = refusal;
            state.result.is_error = true;
            pushProgress("runtime-write-scope", "Project write access unavailable", "error", refusal.message);
            push({ kind: "error", ...refusal, harness: binding.harness });
          }
        }
        captureHermesSessionFromStderr(text);
        if (resumeErrRe.test(text)) state.resumeFailed = true;
        if (!state.adapterConflict) {
          state.adapterConflict = detectBuiltinAdapterConflict(text);
        }
        for (const line of text.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          if (["codex", "claude", "copilot", "grok", "hermes", "opencode"].includes(binding.harness)) {
            recordRuntimeAuthKind(parseHarnessAuthFailure(trimmed, binding.harness)?.kind);
          }
          // Classified before the Claude disclosure rule below: a quota
          // notice on stderr still needs the model-switch recovery.
          recordUsageLimit(trimmed);
          // Claude stderr can include tool payloads. It must not be copied
          // into the generic empty-response diagnostic, which is rendered
          // to the chat transcript.
          if (binding.harness !== "claude") {
            stderrTail.push(trimmed);
            if (stderrTail.length > stderrKeep) stderrTail.shift();
          } else if (/(?:spawn\s+claude\s+ENOENT|claude:\s*command not found|command not found:\s*claude)/i.test(trimmed)) {
            claudeInnerLaunchMissing = true;
          }
        }
      });

      child.on("error", (err: NodeJS.ErrnoException) => {
        childLaunchFailed = true;
        reportLaunchFailure(err);
        req.signal.removeEventListener("abort", onAbort);
        resolve();
      });

      child.on("close", (code) => {
        if (childLaunchFailed) {
          req.signal.removeEventListener("abort", onAbort);
          resolve();
          return;
        }
        if (!hermesDirect) {
          const trailingOpenCodeText = openCodeStdoutDecoder?.end();
          if (trailingOpenCodeText) handleStdoutChunk(trailingOpenCodeText);
          const trailingStdoutText = openCodeStdoutDecoder ? "" : state.stdoutDecoder.end();
          if (trailingStdoutText) handleStdoutChunk(trailingStdoutText);
        }
        captureHermesSessionFromStderr("", true);
        const hermesAttemptFailed = hermesDirect && code !== 0 && !runHandle.stopRequested;
        // A stale native session is retried below without `--resume`. It is
        // still a failed attempt, so never release its buffered stdout or
        // session id, but it is not a terminal runtime-process failure.
        const hermesProcessFailed = hermesAttemptFailed && !state.resumeFailed;
        if (!hermesAttemptFailed && hermesDirect && !state.sessionId && state.pendingHermesSessionId) {
          announceSession(state.pendingHermesSessionId);
        }
        if (hermesProcessFailed) {
          // Hermes has no sign-in window, so its card names the command (#7104).
          const failure = state.runtimeAuthKind === "login"
            ? { code: "harness_auth_required", message: "Hermes needs sign-in. Run `hermes setup` in a terminal, then retry." }
            : runtimeProcessFailure("hermes");
          state.result.is_error = true;
          state.launchFailure ??= failure;
          pushProgress("harness-start", "Hermes exited with an error", "error", failure.message, Date.now() - attemptStartedAt);
          push({ kind: "error", code: failure.code, message: failure.message, harness: binding.harness });
        } else if (hermesStdout && !hermesAttemptFailed) {
          for (const chunk of hermesStdout) {
            const decoded = state.stdoutDecoder.write(chunk);
            if (decoded) handleStdoutChunk(decoded);
          }
          const trailingHermesText = state.stdoutDecoder.end();
          if (trailingHermesText) handleStdoutChunk(trailingHermesText);
        }
        // OpenCode normally emits a JSON error envelope, but older CLI
        // builds can exit non-zero with only stderr. Do not mistake that
        // failed invocation for a successful model application below.
        if ((openCodeDirect || copilotStream || grokDirect || agyDirect) && code !== 0) {
          state.result = { ...state.result, is_error: true };
        }
        // Direct Codex can exit non-zero before (or without) a terminal
        // protocol frame; that failed invocation must not read as a
        // successful empty turn.
        if (codexDirect && code !== 0) {
          state.result = { ...state.result, is_error: true };
        }
        if (grokDirect && code !== 0 && !runHandle.stopRequested) {
          state.grokProcessFailed = {
            exitCode: code,
            emittedDiagnostic: stderrTail.length > 0,
            reason: classifyRuntimeProcessFailure(stderrTail.join("\n")),
          };
        }
        if (agyDirect && code !== 0 && !runHandle.stopRequested) {
          state.agyProcessFailed = true;
        }
        if (binding.harness === "claude" && claudeInnerLaunchMissing) {
          const message = missingRunnerMessage("claude");
          state.result = { ...state.result, is_error: true };
          state.launchFailure ??= {
            code: RUNTIME_AVAILABILITY_ERROR_CODES.claude_missing,
            message,
          };
          push({
            kind: "error",
            code: RUNTIME_AVAILABILITY_ERROR_CODES.claude_missing,
            message,
          });
        }
        // Copilot JSONL stderr can contain raw prompt or tool payloads on
        // a successful malformed stream too. Its only user-facing
        // diagnostics are fixed/redacted protocol messages.
        if (copilotStream) {
          stderrTail.length = 0;
          if (code !== 0) {
            stdoutErrTail.length = 0;
            stdoutErrTail.push("Copilot exited before completing its response.");
          }
        }
        // Grok's stderr can include provider request details or local
        // paths. Its structured errors already yield a fixed diagnostic;
        // an unframed non-zero exit must receive the same redaction.
        if (grokDirect) {
          stderrTail.length = 0;
          stdoutErrTail.length = 0;
          if (code !== 0) stdoutErrTail.push("Grok Build exited before completing its response.");
        }
        pushProgress(
          "harness-start",
          `${binding.harness} exited`,
          hermesAttemptFailed ? "error" : "done",
          hermesProcessFailed ? state.launchFailure?.message : undefined,
          Date.now() - attemptStartedAt,
        );
        if (state.jsonBuf) handleLine(state.jsonBuf);
        const tail = state.assistantFilter.flush();
        if (tail) {
          state.assistantText += tail;
          push({ kind: "assistant_chunk", text: tail });
        }
        // `coven run` is the outer launch vehicle for Codex, Claude, and
        // compatible Coven-backed adapters. Process every final stdout
        // fragment first: an adapter failure can arrive without a
        // trailing newline and has more specific remediation. If the
        // child was truly silent, a non-zero exit is a real runtime
        // failure, not a successful-but-empty assistant response.
        state.covenBackedProcessFailed ||=
          !sshRuntime &&
          localRuntimePlan?.runner === "coven" &&
          !runHandle.stopRequested &&
          !state.covenCompletedSuccessfulResult &&
          typeof code === "number" &&
          code !== 0;
        if (state.covenBackedProcessFailed && typeof code === "number" && code !== 0) {
          state.covenBackedExitCode = code;
        }
        if (state.covenBackedProcessFailed) {
          state.result = { ...state.result, is_error: true };
        }
        req.signal.removeEventListener("abort", onAbort);
        resolve();
      });
    });
  };

  return runAttempt;
}
