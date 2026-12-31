import { resolveBackspaces, stripAnsi } from "@/lib/ansi";
import {
  agyActionOperation,
  agyRefusedCall,
  AGY_UNCONFIRMED_CALL_NOTE,
  addAgyUsage,
  parseAgyStreamEvents,
  type AgyFailureKind,
} from "@/lib/agy-chat";
import type { AssistantFilter } from "@/lib/chat-assistant-filter";
import type { createBoundarySentinel } from "@/lib/chat-boundary-sentinel";
import { modelRejectionInError } from "@/lib/chat-model-state";
import { refusalCopy, refusalMessage } from "@/lib/chat-refusal";
import type { ChatResponseMetadata } from "@/lib/chat-response-metadata";
import type { ChatRuntimeActivity } from "@/lib/chat-runtime-activity";
import { runtimeIdentityForLaunch, withReportedRuntimeModel } from "@/lib/chat-runtime-identity";
import {
  flattenToolResultContent,
  formatToolInputValue,
  formatToolPayload,
  type ToolCallTracker,
} from "@/lib/chat-tool-events";
import type { claudeFastTracker } from "@/lib/claude-fast-mode";
import {
  hasUnsupportedClaudeToolFrame,
  isClaudeStreamJsonFrame,
  isSyntheticClaudeEnvelope,
  parseClaudeMessageEnvelope,
  parseClaudeTextOnlyEnvelope,
} from "@/lib/claude-stream";
import {
  claudeWriteScopeRefusal,
  countClaudeWriteDenials,
  type prepareClaudeWriteScopeFile,
} from "@/lib/claude-write-scope";
import { parseCodexStreamEvent } from "@/lib/codex-compatibility";
import {
  copilotProtocolDiagnostic,
  parseCopilotChatEvent,
  type CopilotMessageTranscript,
  type CopilotTextAssembler,
} from "@/lib/copilot-stream";
import { parseGrokStreamEvent } from "@/lib/grok-build";
import {
  parseGrokCompatibilityEvent,
  quarantineGrokSchema,
  redactedGrokEventFingerprint,
  type resolveGrokCompatibility,
} from "@/lib/grok-compatibility";
import { runtimeDisplayLabel } from "@/lib/harness-adapters";
import { parseHarnessAuthFailure, parseHarnessUsageLimit } from "@/lib/harness-failure";
import {
  quarantineOpenCodeSchema,
  redactedOpenCodeEventFingerprint,
  type resolveOpenCodeCompatibility,
} from "@/lib/opencode-compatibility";
import { handleOpenCodeJsonLine } from "@/lib/opencode-stream";
import { covenRelayedRunError } from "@/lib/runtime-availability";
import { redactedEventFingerprint } from "@/lib/runtime-compatibility";
import { modelForCaveFromRuntimeEcho } from "@/lib/runtime-models";
import type { ReasoningBlockTracker } from "@/lib/server/chat-reasoning-projection";
import type { resolveInstalledClaudeRuntime } from "@/lib/server/claude-runtime-compatibility";
import {
  claudeRefusedCallIds,
  claudeReportedRefusals,
  openCodeReportedRefusal,
  turnRefusal,
  type RefusalContext,
  type ReportedRefusal,
} from "@/lib/server/classify-refusal";
import type { StreamEvent } from "@/lib/stream-events";
import { parseCostUsd, parseStreamJsonUsage, type TurnUsage } from "@/lib/usage-format";
import type { LocalRuntimePlan, SendBody } from "./chat-send-helpers";
import { TOOL_HOOK_RE } from "./chat-send-helpers";
import type { prepareCopilotChatRouting } from "./copilot-routing";

export type ChatSendTurnResult = {
  duration_ms?: number;
  is_error?: boolean;
  usage?: TurnUsage;
  costUsd?: number;
};

export type ChatSendLaunchFailure = {
  code: string;
  message: string;
  fix?: "update-coven";
};

export interface ChatSendLineParserState {
  replyLaunchId: string | null | undefined;
  readonly sessionId: string | null;
  grokSessionId: string | null;
  openCodeSessionId: string | null;
  agyConversationId: string | null;
  agyTurnUsage: TurnUsage | undefined;
  agyFailure: AgyFailureKind | null;
  agyQuietEnds: string[];
  agyRefusalTitle: string | null;
  agyUnknownEventNoticeSent: boolean;
  codexSessionId: string | null;
  codexUnknownEventCount: number;
  readonly assistantFilter: AssistantFilter;
  assistantText: string;
  claudeWriteDenied: boolean;
  claudeScopeRefused: boolean;
  result: ChatSendTurnResult;
  launchFailure: ChatSendLaunchFailure | null;
  covenCompletedSuccessfulResult: boolean;
  readonly toolTracker: ToolCallTracker;
  readonly reasoningTracker: ReasoningBlockTracker;
  readonly claudeEnvelopeToolsEnabled: boolean;
  claudeFallbackFingerprintLogged: boolean;
  resumeFailed: boolean;
  openCodeCompatibilityHealthNoticeSent: boolean;
  openCodeProtocolQuarantineNoticeSent: boolean;
  openCodeStructuredProtocolQuarantined: boolean;
  openCodeModelRejected: boolean;
  grokCompatibilityHealthNoticeSent: boolean;
  grokStructuredProtocolQuarantined: boolean;
  grokProtocolQuarantineNoticeSent: boolean;
  confirmedModel: string | null;
}

export interface ChatSendLineParserContext {
  state: ChatSendLineParserState;
  body: Pick<SendBody, "familiarId">;
  binding: { harness: string; display_name?: string | null };
  selectedModel: string | null;
  sshRuntime: boolean;
  localRuntimePlan: LocalRuntimePlan | null;
  writeScopeFile: ReturnType<typeof prepareClaudeWriteScopeFile> | undefined;
  copilotStream: Awaited<ReturnType<typeof prepareCopilotChatRouting>>["spec"];
  copilotSessionHint: string | null;
  copilotText: CopilotTextAssembler;
  copilotTranscript: CopilotMessageTranscript;
  grokDirect: boolean;
  grokSessionHint: string | null;
  grokCompatibility: Awaited<ReturnType<typeof resolveGrokCompatibility>> | null;
  agyDirect: boolean;
  agyRefusedCalls: ReportedRefusal[];
  openCodeDirect: boolean;
  openCodeCompatibility: Awaited<ReturnType<typeof resolveOpenCodeCompatibility>> | null;
  codexDirect: boolean;
  codexSchema: Parameters<typeof parseCodexStreamEvent>[1] | null;
  codexUnknownEventFingerprints: Set<string>;
  hermesDirect: boolean;
  claudeCompatibility: NonNullable<Awaited<ReturnType<typeof resolveInstalledClaudeRuntime>>>["compatibility"] | null;
  claudeHookEvidenceEnabled: boolean;
  fastTracker: ReturnType<typeof claudeFastTracker> | null;
  boundarySentinel: ReturnType<typeof createBoundarySentinel> | null;
  responseMetadata: ChatResponseMetadata;
  runtimeRefusedCalls: ReportedRefusal[];
  resumeErrRe: RegExp;
  push: (incoming: StreamEvent) => void;
  pushProgress: (
    id: string,
    label: string,
    status: "running" | "done" | "notice" | "error",
    detail?: string,
    durationMs?: number,
  ) => void;
  publishRuntimeIdentity: () => void;
  updateActivityAvailability: (patch: Partial<Pick<ChatRuntimeActivity, "tools" | "reasoning">>) => void;
  announceSession: (id: string) => void;
  refusalContext: (runtime?: { runsCommands: boolean }) => RefusalContext;
  noteCodexRefusal: (tool: {
    name: string;
    input?: unknown;
    output?: string;
    isError: boolean;
    outcome?: string;
  }) => void;
  observeReasoning: (event: {
    id: string;
    phase: "running" | "complete" | "unavailable";
    text?: string;
    unavailableReason?: "provider-withheld";
  }) => void;
  reportCopilotProtocolDiagnostic: (code: string, detail: string) => void;
  rememberPendingCopilotToolCompletion: (
    toolCallId: string,
    completion: { output: string | undefined; isError: boolean },
  ) => void;
  settlePendingCopilotToolCompletion: (toolCallId: string) => void;
  quarantineGrokProtocol: (
    detail: "malformed-jsonl-event" | "unframed-jsonl-event" | `unknown-event:${string}`,
  ) => void;
  quarantineOpenCodeProtocol: (
    label: string,
    detail: "malformed-json-event" | "oversized-jsonl-event",
  ) => void;
  reportClaudeFrameIncompatibility: (frame: unknown, reason: "malformed" | "unsupported") => void;
  withholdSyntheticNotice: (text: string) => boolean;
  recordRuntimeAuthKind: (kind: "login" | "configuration" | null | undefined) => void;
  recordUsageLimitKind: (kind: "quota" | "rate" | null | undefined) => void;
  recordUsageLimit: (text: unknown) => void;
  recordStdoutErrorTail: (text: string, force?: boolean) => void;
  recordRelayedError: (text: string) => void;
  captureCodexAdapterFailure: (text: string) => void;
}

const MAX_AGY_FRAME_CHARS = 512 * 1024;
const MAX_CODEX_JSONL_FRAME_CHARS = 256 * 1024;

export function createChatSendLineParser(ctx: ChatSendLineParserContext): (rawLine: string) => void {
  const {
    state,
    body,
    binding,
    selectedModel,
    sshRuntime,
    localRuntimePlan,
    writeScopeFile,
    copilotStream,
    copilotSessionHint,
    copilotText,
    copilotTranscript,
    grokDirect,
    grokSessionHint,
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
    resumeErrRe,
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
  } = ctx;

  // Copilot JSONL stream (cave-yesg): the CLI's own event schema, not
  // claude stream-json. Text arrives as message deltas + a full-content
  // message frame (deduped by CopilotTextAssembler); tool calls arrive as
  // toolRequests / execution_start / execution_complete keyed on a native
  // toolCallId, which maps onto the tracker's envelope lifecycle so live
  // chips, textOffset interleaving, and persistedTools all work exactly
  // as they do for claude. Non-JSON stdout is never assistant text on
  // this protocol — it only feeds the empty-response diagnostic tail.
  const handleCopilotLine = (line: string, isJson: boolean) => {
    if (isJson) {
      try {
        const raw = JSON.parse(line);
        const protocol = copilotStream?.protocol;
        if (!protocol) return;
        const ev = parseCopilotChatEvent(raw, protocol);
        if (!ev) {
          const diagnostic = copilotProtocolDiagnostic(raw, protocol);
          if (diagnostic) reportCopilotProtocolDiagnostic(diagnostic.code, diagnostic.message);
          return;
        }
        // The protocol defines identity only on assistant messages. A
        // later report replaces (or invalidates) the previous observation.
        if (ev.kind === "message") {
          responseMetadata.runtimeIdentity = withReportedRuntimeModel(
            responseMetadata.runtimeIdentity ?? runtimeIdentityForLaunch(binding.harness), ev.model,
          );
          publishRuntimeIdentity();
          const reported = responseMetadata.runtimeIdentity.model;
          state.confirmedModel = reported && selectedModel
            ? modelForCaveFromRuntimeEcho(binding.harness, selectedModel, reported)
            : reported;
        }
        // Copilot only echoes the session id on the final result frame;
        // announce the id Cave launched with as soon as the stream is
        // live so the client can adopt the conversation immediately.
        if (!state.sessionId && copilotSessionHint) announceSession(copilotSessionHint);
        switch (ev.kind) {
          case "text_delta": {
            const text = copilotText.delta(ev.messageId, ev.text, ev.frameId);
            if (text) {
              const previousAssistantText = state.assistantText;
              state.assistantText = copilotTranscript.appendDelta(ev.messageId, text);
              // Deltas for distinct message ids can interleave. Append
              // only when the aggregate transcript really gained a tail;
              // otherwise send the reconciled transcript to every client.
              if (state.assistantText === `${previousAssistantText}${text}`) {
                push({ kind: "assistant_chunk", text });
              } else {
                push({ kind: "assistant_replace", text: state.assistantText });
              }
            }
            break;
          }
          case "message": {
            const text = copilotText.message(ev.messageId, ev.content);
            const replacement = copilotText.takeReplacement(ev.messageId);
            const correctionStart = copilotTranscript.offset(ev.messageId);
            const previousMessageLength = copilotTranscript.messageLength(ev.messageId);
            const previousAssistantText = state.assistantText;
            const correctedText = copilotTranscript.setMessage(ev.messageId, ev.content);
            // Tools can be announced after a delta but before this final
            // frame. Shift later tool positions for every length change,
            // including the normal "append suffix" confirmation path.
            state.toolTracker.rebaseTextOffsets(
              correctionStart + previousMessageLength,
              ev.content.length - previousMessageLength,
            );
            state.reasoningTracker.rebaseTextOffsets(
              correctionStart + previousMessageLength,
              ev.content.length - previousMessageLength,
            );
            if (replacement) {
              // A full frame corrects only its own message. Rebuild from
              // per-message spans so an interleaved later message survives.
              state.assistantText = correctedText;
              push({ kind: "assistant_replace", text: state.assistantText });
            } else if (correctedText === previousAssistantText) {
              state.assistantText = correctedText;
            } else if (correctedText === `${previousAssistantText}${text}`) {
              state.assistantText = correctedText;
              push({ kind: "assistant_chunk", text });
            } else {
              // Even an empty message can add a transcript boundary. Send
              // the authoritative text so clients retain that separator.
              state.assistantText = correctedText;
              push({ kind: "assistant_replace", text: state.assistantText });
            }
            if (ev.malformedToolRequests) {
              reportCopilotProtocolDiagnostic(
                "malformed-tool-event",
                "Copilot CLI emitted a malformed tool-activity event; assistant chat continues but tool details may be incomplete. Update the Copilot runtime schema or CLI.",
              );
            }
            // Tool requests announce calls before execution starts; the
            // tracker links the later execution_start onto the same id.
            for (const req of ev.toolRequests) {
              boundarySentinel?.observe(req.name, req.input);
              const toolEv = state.toolTracker.envelopeToolUse(
                req.toolCallId,
                req.name,
                formatToolInputValue(req.input),
                state.assistantText.length,
              );
              if (toolEv) push({ kind: "tool_use", ...toolEv });
              settlePendingCopilotToolCompletion(req.toolCallId);
            }
            break;
          }
          case "tool_start": {
            boundarySentinel?.observe(ev.toolName, ev.input);
            const toolEv = state.toolTracker.envelopeToolStart(
              ev.toolCallId,
              ev.toolName,
              formatToolInputValue(ev.input),
              state.assistantText.length,
            );
            if (toolEv) push({ kind: "tool_use", ...toolEv });
            settlePendingCopilotToolCompletion(ev.toolCallId);
            break;
          }
          case "tool_end": {
            const toolEv = state.toolTracker.envelopeToolResult(
              ev.toolCallId,
              ev.output,
              ev.isError,
            );
            if (toolEv) push({ kind: "tool_use", ...toolEv });
            else if (!state.toolTracker.hasSettledEnvelopeId(ev.toolCallId)) {
              rememberPendingCopilotToolCompletion(ev.toolCallId, {
                output: ev.output,
                isError: ev.isError,
              });
            }
            break;
          }
          case "result": {
            if (!state.sessionId && ev.sessionId) announceSession(ev.sessionId);
            state.result = {
              duration_ms: ev.durationMs,
              is_error: ev.isError,
            };
            break;
          }
        }
        return;
      } catch {
        // Never persist raw malformed JSONL: tool inputs and outputs can
        // contain prompts, paths, or secrets. Keep diagnostics fixed and
        // redacted just like other protocol-drift reporting.
        const code = "malformed-jsonl";
        reportCopilotProtocolDiagnostic(code, "Copilot emitted a malformed protocol frame.");
        recordStdoutErrorTail("Copilot emitted a malformed protocol frame.", true);
        return;
      }
    }
    // Direct Copilot stdout is protocol-only. Preserve no raw text here:
    // future CLIs may write prompts, paths, tool input, or output before
    // their JSONL frame, and the generic empty-response error is persisted.
    reportCopilotProtocolDiagnostic(
      "unframed-output",
      "Copilot emitted an unrecognized protocol frame.",
    );
    recordStdoutErrorTail("Copilot emitted an unrecognized protocol frame.", true);
  };

  const handleGrokLine = (line: string, isJson: boolean) => {
    if (!state.grokCompatibilityHealthNoticeSent && grokCompatibility?.diagnostic) {
      state.grokCompatibilityHealthNoticeSent = true;
      const label = grokCompatibility.diagnostic === "streaming-json-unavailable"
        ? "This Grok Build client does not advertise streaming JSON; continuing without tool activity"
        : grokCompatibility.diagnostic === "built-in-schema-expired"
          ? "Grok Build's built-in compatibility schema has expired; continuing without tool activity"
          : grokCompatibility.diagnostic === "no-compatible-schema"
            ? "This Grok Build client has no verified tool-event schema; continuing without tool activity"
            : "Grok Build's structured event protocol is unavailable; continuing without tool activity";
      pushProgress("grok-compatibility", label, "notice", grokCompatibility.diagnostic);
    }
    if (grokCompatibility?.mode === "plain") {
      // Plain output is safe only while it is prose. A changed client can
      // still emit an unverified JSON envelope even after capability
      // probing failed; never turn that possible tool payload into a
      // persisted assistant message or diagnostic.
      let unverifiedStructuredOutput = false;
      if (isJson) {
        try {
          const candidate = JSON.parse(line);
          unverifiedStructuredOutput = !!candidate && typeof candidate === "object";
        } catch {
          // Plain prose can begin with a brace or bracket. It has no
          // parseable structured boundary, so preserve it as text.
        }
      }
      if (unverifiedStructuredOutput) {
        recordStdoutErrorTail("Grok Build emitted an unverified structured event", true);
        if (!state.grokProtocolQuarantineNoticeSent) {
          state.grokProtocolQuarantineNoticeSent = true;
          pushProgress(
            "grok-compatibility",
            "Grok Build emitted unverified structured output; continuing without tool activity",
            "notice",
            "unverified-structured-output",
          );
        }
        return;
      }
      const text = `${resolveBackspaces(stripAnsi(line))}\n`;
      // Plain mode has no native session event. Once actual assistant
      // prose arrives, the launched UUID is safe to retain for persistence
      // and the next resume; do not manufacture it for raw envelopes.
      if (!state.grokSessionId && grokSessionHint) state.grokSessionId = grokSessionHint;
      if (!state.sessionId && grokSessionHint) announceSession(grokSessionHint);
      state.assistantText += text;
      push({ kind: "assistant_chunk", text });
      return;
    }
    if (!isJson) {
      quarantineGrokProtocol("unframed-jsonl-event");
      return;
    }
    try {
      const raw = JSON.parse(line);
      const event = state.grokStructuredProtocolQuarantined
        ? parseGrokStreamEvent(raw, grokCompatibility?.schema)
        : parseGrokCompatibilityEvent(raw, grokCompatibility?.schema);
      // A fresh native session's id is assigned by Cave because Grok only
      // returns it in its final frame. Once its first response frame
      // confirms the process is live, retain that id for a cancelled
      // partial turn too. Do not persist an id for a startup error: Grok
      // did not create a resumable session in that case.
      if (event.kind === "text" || event.kind === "end") {
        if (!state.grokSessionId && grokSessionHint) state.grokSessionId = grokSessionHint;
        if (!state.sessionId && grokSessionHint) announceSession(grokSessionHint);
      }
      switch (event.kind) {
        case "text":
          state.assistantText += event.text;
          push({ kind: "assistant_chunk", text: event.text });
          return;
        case "end":
          if (event.sessionId) state.grokSessionId = event.sessionId;
          if (!state.sessionId && event.sessionId) announceSession(event.sessionId);
          // Grok does not report a model in this event. Successful exit
          // proves neither the resolved default nor an alias's target.
          state.result = {
            is_error: false,
            usage: parseStreamJsonUsage(event.usage),
            costUsd: parseCostUsd(event.totalCostUsd),
          };
          return;
        case "error":
          state.result = {
            is_error: true,
            usage: parseStreamJsonUsage(event.usage),
            costUsd: parseCostUsd(event.totalCostUsd),
          };
          // Provider error frames are untrusted structured payloads; keep
          // their values out of transcript diagnostics, and only the
          // verdict on what failed (#7104).
          recordRuntimeAuthKind(parseHarnessAuthFailure(event.message, binding.harness)?.kind);
          recordUsageLimit(event.message);
          recordStdoutErrorTail("Grok Build returned a structured error", true);
          return;
        case "tool_request":
        case "tool_start": {
          boundarySentinel?.observe(event.name, event.input);
          const started = event.kind === "tool_start"
            ? state.toolTracker.envelopeToolStart(event.id, event.name, formatToolInputValue(event.input), state.assistantText.length)
            : state.toolTracker.envelopeToolUse(event.id, event.name, formatToolInputValue(event.input), state.assistantText.length);
          if (started) push({ kind: "tool_use", ...started });
          const progress = state.toolTracker.consumePendingEnvelopeProgress(event.id);
          if (progress) push({ kind: "tool_use", ...progress });
          const ended = state.toolTracker.consumePendingEnvelopeResult(event.id);
          if (ended) push({ kind: "tool_use", ...ended });
          return;
        }
        case "tool_progress": {
          const progress = state.toolTracker.envelopeToolProgress(event.id, typeof event.output === "string" ? event.output : formatToolInputValue(event.output));
          if (progress) push({ kind: "tool_use", ...progress });
          return;
        }
        case "tool_end": {
          const ended = state.toolTracker.envelopeToolResult(event.id, typeof event.output === "string" ? event.output : formatToolInputValue(event.output), event.isError);
          if (ended) push({ kind: "tool_use", ...ended });
          return;
        }
        case "tool_complete": {
          boundarySentinel?.observe(event.name, event.input);
          const started = state.toolTracker.envelopeToolUse(event.id, event.name, formatToolInputValue(event.input), state.assistantText.length);
          if (started) push({ kind: "tool_use", ...started });
          const progress = state.toolTracker.consumePendingEnvelopeProgress(event.id);
          if (progress) push({ kind: "tool_use", ...progress });
          // A terminal frame can be flushed before the combined snapshot.
          // Keep ToolCallTracker's first terminal outcome instead of
          // overwriting it with a later duplicate completion.
          const reorderedEnd = state.toolTracker.consumePendingEnvelopeResult(event.id);
          if (reorderedEnd) {
            push({ kind: "tool_use", ...reorderedEnd });
            return;
          }
          const ended = state.toolTracker.envelopeToolResult(event.id, typeof event.output === "string" ? event.output : formatToolInputValue(event.output), event.isError);
          if (ended) push({ kind: "tool_use", ...ended });
          return;
        }
        case "unknown":
          state.grokStructuredProtocolQuarantined = true;
          quarantineGrokSchema(grokCompatibility?.schema);
          recordStdoutErrorTail("Grok Build emitted a malformed structured event", true);
          if (!state.grokProtocolQuarantineNoticeSent) {
            state.grokProtocolQuarantineNoticeSent = true;
            pushProgress(
              "grok-compatibility",
              "Grok Build sent an unrecognized event; future turns will use safe plain chat until a compatible schema is available",
              "notice",
              `unknown-event:${redactedGrokEventFingerprint(raw)}`,
            );
          }
          return;
        case "ignore":
          return;
      }
    } catch {
      /* not valid JSON after all — fall through to the error tail */
    }
    quarantineGrokProtocol("malformed-jsonl-event");
  };

  // Antigravity CLI stream-json (#6852). Every stdout line is a protocol
  // frame; the parser and its fixtures live in src/lib/agy-chat.ts. AGY
  // values are untrusted: tool output goes only to tool bubbles, and an
  // error string is reduced to a fixed category, never shown verbatim.
  // Calls AGY finished with no output count as done once AGY moves on.
  const flushAgyQuietEnds = () => {
    for (const id of state.agyQuietEnds) {
      const ended = state.toolTracker.envelopeToolResult(id, "", false);
      if (ended) push({ kind: "tool_use", ...ended });
    }
    state.agyQuietEnds = [];
  };

  const handleAgyLine = (line: string) => {
    if (line.length > MAX_AGY_FRAME_CHARS || !line.trimStart().startsWith("{")) {
      recordStdoutErrorTail("Antigravity CLI wrote an unframed line", true);
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      recordStdoutErrorTail("Antigravity CLI wrote a malformed event", true);
      return;
    }
    for (const event of parseAgyStreamEvents(raw)) {
      switch (event.kind) {
        case "init":
          if (event.conversationId) {
            state.agyConversationId = event.conversationId;
            if (!state.sessionId) announceSession(event.conversationId);
          }
          break;
        case "text":
          flushAgyQuietEnds();
          state.assistantText += event.text;
          push({ kind: "assistant_chunk", text: event.text });
          break;
        case "tool_start": {
          boundarySentinel?.observe(event.name, event.input);
          const started = state.toolTracker.envelopeToolStart(
            event.id,
            event.name,
            formatToolInputValue(event.input),
            state.assistantText.length,
          );
          if (started) push({ kind: "tool_use", ...started });
          const reorderedEnd = state.toolTracker.consumePendingEnvelopeResult(event.id);
          if (reorderedEnd) push({ kind: "tool_use", ...reorderedEnd });
          break;
        }
        case "tool_end": {
          const refused = event.isError ? agyRefusedCall(event.name, event.input, event.output) : null;
          if (refused) agyRefusedCalls.push(refused);
          if (!event.isError && event.output == null && state.toolTracker.hasOpenEnvelopeCall(event.id)) {
            state.agyQuietEnds.push(event.id);
            break;
          }
          const ended = state.toolTracker.envelopeToolResult(event.id, event.output ?? "", event.isError, refused ? "rejected" : undefined);
          if (ended) push({ kind: "tool_use", ...ended });
          break;
        }
        case "step_usage":
          flushAgyQuietEnds();
          state.agyTurnUsage = addAgyUsage(state.agyTurnUsage, event.usage);
          break;
        case "result": {
          if (event.conversationId) {
            state.agyConversationId ??= event.conversationId;
            if (!state.sessionId) announceSession(event.conversationId);
          }
          state.agyFailure = event.failure;
          if (event.failure === "conversation_not_found") state.resumeFailed = true;
          state.result = {
            ...state.result,
            is_error: !event.ok,
            // Result usage is cumulative across a resumed conversation;
            // the summed step usage is this turn's.
            usage: state.agyTurnUsage,
          };
          const reported: ReportedRefusal[] = agyRefusedCalls.length
            ? agyRefusedCalls
            : event.deniedActions.map((entry) => ({ operation: agyActionOperation(entry.action) }));
          const refusal = turnRefusal(
            runtimeDisplayLabel(binding.harness),
            reported,
            // AGY runs no shell commands in Cave in any mode.
            refusalContext({ runsCommands: false }),
            { ended: !state.assistantText.trim() },
          );
          if (refusal) {
            // The calls in the refused batch may not have run.
            for (const id of state.agyQuietEnds) {
              const unconfirmed = state.toolTracker.envelopeToolUnconfirmed(id, AGY_UNCONFIRMED_CALL_NOTE);
              if (unconfirmed) push({ kind: "tool_use", ...unconfirmed });
            }
            state.agyQuietEnds = [];
            // Name the action and the project, never the path (#7104, #6356).
            const familiarName = binding.display_name?.trim() || body.familiarId;
            const copy = refusalCopy(refusal, familiarName);
            state.agyRefusalTitle = copy.title;
            const message = refusalMessage(refusal, familiarName);
            pushProgress("agy-permission", copy.title, "error", message);
            push({ kind: "error", code: "action_refused", message, harness: binding.harness, refusal });
          } else {
            flushAgyQuietEnds();
          }
          if (!event.ok && event.failure !== "interrupted") {
            recordStdoutErrorTail("Antigravity CLI returned an error result", true);
          }
          break;
        }
        case "unknown":
          // A new AGY event type: keep the turn going and report its
          // shape once (event name and key names, never values).
          if (!state.agyUnknownEventNoticeSent) {
            state.agyUnknownEventNoticeSent = true;
            pushProgress(
              "agy-compatibility",
              "Antigravity CLI sent an event Cave does not recognize; some activity may be missing",
              "notice",
              `unknown-event:${event.fingerprint}`,
            );
          }
          break;
        case "ignore":
          break;
      }
    }
  };

  const handleOpenCodeLine = (line: string) => {
    // Current OpenCode can write a human-oriented permission control
    // notice to stdout. Only structured mode has framing sufficient to
    // recognize it without risking a valid assistant-text loss.
    const plainText = resolveBackspaces(stripAnsi(line));
    if (openCodeCompatibility?.mode === "plain") {
      // Plain stdout has no framing that can distinguish OpenCode's control
      // notice from an assistant reply that happens to contain the same
      // words. Preserve every line rather than silently dropping valid text.
      const text = `${plainText}\n`;
      state.assistantText += text;
      push({ kind: "assistant_chunk", text });
      return;
    }
    // Structured JSON supplies a protocol boundary, so this known CLI
    // control line cannot be mistaken for assistant content.
    // It is the runtime's record of a refusal, which the turn's card names.
    const refusedByOpenCode = openCodeReportedRefusal(plainText);
    if (refusedByOpenCode) {
      runtimeRefusedCalls.push(refusedByOpenCode);
      return;
    }
    // Current OpenCode writes this human-oriented permission control
    // notice to stdout even in `--format json` mode before it rejects the
    // request. It is neither an event nor assistant output; parsing it as
    // JSON would incorrectly quarantine an otherwise compatible stream.
    if (state.openCodeStructuredProtocolQuarantined) {
      // The schema has already proven incompatible in this stream. Keep
      // only text that still satisfies its explicit envelope/kind contract;
      // never allow later frames to create tools, results, or sessions.
      handleOpenCodeJsonLine(line, openCodeCompatibility?.schema, {
        onText: (ev) => {
          const text = ev.text.endsWith("\n") ? ev.text : `${ev.text}\n`;
          state.assistantText += text;
          push({ kind: "assistant_chunk", text });
        },
      });
      return;
    }
    handleOpenCodeJsonLine(line, openCodeCompatibility?.schema, {
      onSession: (nativeSessionId) => {
        state.openCodeSessionId = nativeSessionId;
        if (!state.sessionId) announceSession(nativeSessionId);
      },
      onText: (ev) => {
        const text = ev.text.endsWith("\n") ? ev.text : `${ev.text}\n`;
        state.assistantText += text;
        push({ kind: "assistant_chunk", text });
      },
      onTool: (ev) => {
        boundarySentinel?.observe(ev.name, ev.input);
        const started = state.toolTracker.envelopeToolUse(
          ev.id,
          ev.name,
          formatToolInputValue(ev.input),
          state.assistantText.length,
        );
        if (started) push({ kind: "tool_use", ...started });
        // A split terminal result can arrive before this combined
        // terminal snapshot. Preserve the first terminal outcome.
        const reorderedEnd = state.toolTracker.consumePendingEnvelopeResult(ev.id);
        if (reorderedEnd) {
          push({ kind: "tool_use", ...reorderedEnd });
          return;
        }
        const ended = state.toolTracker.envelopeToolResult(
          ev.id,
          typeof ev.output === "string" ? ev.output : formatToolInputValue(ev.output),
          ev.isError,
          ev.outcome,
          ev.durationMs,
        );
        if (ended) push({ kind: "tool_use", ...ended });
      },
      onToolStart: (ev) => {
        boundarySentinel?.observe(ev.name, ev.input);
        const startTool = ev.executionObserved === false
          ? state.toolTracker.envelopeToolUse.bind(state.toolTracker)
          : state.toolTracker.envelopeToolStart.bind(state.toolTracker);
        const started = startTool(
          ev.id,
          ev.name,
          formatToolInputValue(ev.input),
          state.assistantText.length,
        );
        if (started) push({ kind: "tool_use", ...started });
        const reorderedProgress = state.toolTracker.consumePendingEnvelopeProgress(ev.id);
        if (reorderedProgress) push({ kind: "tool_use", ...reorderedProgress });
        const reorderedEnd = state.toolTracker.consumePendingEnvelopeResult(ev.id);
        if (reorderedEnd) push({ kind: "tool_use", ...reorderedEnd });
      },
      onToolProgress: (ev) => {
        const progress = state.toolTracker.envelopeToolProgress(
          ev.id,
          typeof ev.output === "string" ? ev.output : formatToolInputValue(ev.output),
        );
        if (progress) push({ kind: "tool_use", ...progress });
      },
      onToolEnd: (ev) => {
        const ended = state.toolTracker.envelopeToolResult(
          ev.id,
          typeof ev.output === "string" ? ev.output : formatToolInputValue(ev.output),
          ev.isError,
          ev.outcome,
        );
        if (ended) push({ kind: "tool_use", ...ended });
      },
      onUsage: (ev) => {
        // Terminal step_finish token counters (input/output/cache) plus
        // cost, normalized by the shared defensive validators at the
        // Cave boundary. A client that omits either leaves it un-emitted.
        state.result = {
          ...state.result,
          usage: parseStreamJsonUsage(ev.usage),
          costUsd: parseCostUsd(ev.totalCostUsd),
        };
      },
      onError: (ev) => {
        // This is an explicit error envelope, so retain its error state
        // even if its message does not match the generic stderr filter.
        // Error envelopes are provider-controlled and can repeat prompts,
        // paths, command output, or credentials. Retain only the model
        // rejection classification needed for response metadata; never
        // copy their message into a persisted/user-visible diagnostic.
        // A usage limit is not a model rejection even when its prose says
        // "model unavailable": the id was accepted, the plan is spent.
        const openCodeUsageLimit = parseHarnessUsageLimit(ev.message, binding.harness);
        recordUsageLimitKind(openCodeUsageLimit?.kind);
        recordRuntimeAuthKind(parseHarnessAuthFailure(ev.message, binding.harness)?.kind);
        if (!openCodeUsageLimit) {
          state.openCodeModelRejected ||= modelRejectionInError(ev.message);
        }
        state.resumeFailed ||= resumeErrRe.test(ev.message);
        recordStdoutErrorTail("OpenCode reported an error event", true);
        state.result = { ...state.result, is_error: true };
      },
      onOther: (ev, rawEvent) => {
        // Do not treat arbitrary `text`/`content` on an unknown envelope
        // as assistant output: tool progress and provider errors often
        // carry those fields and may contain secrets or file contents.
        state.openCodeStructuredProtocolQuarantined = true;
        updateActivityAvailability({ tools: "disabled" });
        quarantineOpenCodeSchema(openCodeCompatibility?.schema);
        if (!state.openCodeProtocolQuarantineNoticeSent) {
          state.openCodeProtocolQuarantineNoticeSent = true;
          pushProgress(
            "opencode-compatibility",
            "OpenCode sent an unrecognized event; future turns will use safe plain chat until a compatible schema is available",
            "notice",
            `${ev.diagnostic ?? "unknown-event"}:${redactedOpenCodeEventFingerprint(rawEvent)}`,
          );
        }
      },
      onMalformedJson: () => {
        quarantineOpenCodeProtocol(
          "OpenCode sent a malformed event; future turns will use safe plain chat until a compatible schema is available",
          "malformed-json-event",
        );
      },
    });
  };

  // Codex direct JSONL (cave-53iko.1): `codex exec --json` stdout is
  // protocol-only. Every line feeds the versioned, capability-gated
  // parser; prose, malformed frames, and unknown shapes become bounded
  // shape-only diagnostics — never assistant text or persisted payloads.
  const recordCodexUnknownEvent = (fingerprint: string) => {
    state.codexUnknownEventCount += 1;
    if (codexUnknownEventFingerprints.size < 3) {
      codexUnknownEventFingerprints.add(fingerprint);
    }
  };
  const handleCodexDirectLine = (line: string) => {
    if (!codexSchema) return;
    if (line.length > MAX_CODEX_JSONL_FRAME_CHARS) {
      recordCodexUnknownEvent("oversized-jsonl");
      recordStdoutErrorTail("Codex emitted an oversized protocol frame", true);
      return;
    }
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) {
      // Fixed, payload-free diagnostic, exactly like the Copilot JSONL
      // path: future CLIs may write prompts or tool data before a frame.
      recordCodexUnknownEvent("unframed-output");
      recordStdoutErrorTail("Codex emitted an unrecognized protocol line", true);
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      recordCodexUnknownEvent("malformed-jsonl");
      recordStdoutErrorTail("Codex emitted a malformed protocol frame", true);
      return;
    }
    const event = parseCodexStreamEvent(parsed, codexSchema);
    if (!event || event.kind === "ignored") return;
    switch (event.kind) {
      case "session": {
        state.codexSessionId = event.sessionId;
        if (!state.sessionId) announceSession(event.sessionId);
        return;
      }
      case "text": {
        const text = event.text.endsWith("\n") ? event.text : `${event.text}\n`;
        state.assistantText += text;
        push({ kind: "assistant_chunk", text });
        return;
      }
      case "reasoning": {
        observeReasoning(event);
        return;
      }
      case "tool_start": {
        boundarySentinel?.observe(event.name, event.input);
        const input = formatToolInputValue(event.input);
        const started = state.toolTracker.envelopeToolStart(
          event.id,
          event.name,
          input,
          state.assistantText.length,
        );
        if (started) push({ kind: "tool_use", ...started });
        else {
          // item.updated refreshes an already-announced call's input.
          const updated = state.toolTracker.envelopeToolInput(event.id, input);
          if (updated) push({ kind: "tool_use", ...updated });
        }
        const reorderedEnd = state.toolTracker.consumePendingEnvelopeResult(event.id);
        if (reorderedEnd) push({ kind: "tool_use", ...reorderedEnd });
        return;
      }
      case "tool_end": {
        boundarySentinel?.observe(event.name, event.input);
        // A terminal item carries its full description, so a completion
        // whose start frame was never seen still settles as one bubble.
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
        return;
      }
      case "failure": {
        // Terminal Codex failure: error state only — the engine already
        // stripped every payload from this event.
        state.result = { ...state.result, is_error: true };
        recordRuntimeAuthKind(event.authKind);
        recordUsageLimitKind(event.usageLimit);
        recordStdoutErrorTail("Codex reported a failure event", true);
        return;
      }
      case "usage": {
        // turn.completed token counters (input/output/cache). Codex reports
        // no cost, so costUsd stays absent and the meter shows null for it.
        state.result = { ...state.result, usage: parseStreamJsonUsage(event.usage) };
        return;
      }
      case "unknown": {
        recordCodexUnknownEvent(event.fingerprint);
        return;
      }
    }
  };

  return (rawLine: string) => {
    // stdout is split on bare \n; external adapters (copilot) emit CRLF,
    // and a trailing \r would both fail the endsWith("}") JSON sniff and
    // leak into bubble text.
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    // Plain fallback is ordinary assistant text, so preserve empty lines;
    // structured JSONL control frames can still ignore blank transport rows.
    if (!line && !(openCodeDirect && openCodeCompatibility?.mode === "plain")) return;
    if (openCodeDirect && !state.openCodeCompatibilityHealthNoticeSent && openCodeCompatibility?.diagnostic) {
      state.openCodeCompatibilityHealthNoticeSent = true;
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
    const openCodePlainFallback = openCodeDirect && openCodeCompatibility?.mode === "plain";
    // Plain OpenCode has no structured error envelope, so stdout cannot
    // distinguish a real resume failure from an assistant reply quoting it.
    // Preserve every line rather than converting ordinary reply text into
    // a dropped retry signal.
    // AGY frames carry assistant text that may quote these phrases; its
    // missing-conversation result is classified by the parser instead.
    if (!openCodePlainFallback && !agyDirect && resumeErrRe.test(line)) state.resumeFailed = true;
    const isJson = !hermesDirect && line.startsWith("{") && line.endsWith("}");
    // JSON.parse accepts primitive roots too. Claude needs those values to
    // reach the redacted compatibility boundary instead of plain stdout.
    const isClaudeStreamFrame = binding.harness === "claude" && isClaudeStreamJsonFrame(line);
    if (copilotStream) {
      // Direct Copilot output is JSONL. A truncated frame still starts
      // with `{`, so route it through the fixed redacted diagnostic path
      // instead of ever adding raw tool data to stdout error tails.
      handleCopilotLine(line, isJson || line.trimStart().startsWith("{"));
      return;
    }
    if (grokDirect) {
      // Plain Grok fallback must not make a structured envelope with
      // leading whitespace look like harmless assistant prose.
      handleGrokLine(line, isJson || /^[{\[]/.test(line.trimStart()));
      return;
    }
    if (agyDirect) {
      handleAgyLine(line);
      return;
    }
    if (openCodeDirect) {
      handleOpenCodeLine(line);
      return;
    }
    if (codexDirect) {
      handleCodexDirectLine(line);
      return;
    }
    if (isJson || isClaudeStreamFrame) {
      try {
        const ev = JSON.parse(line) as {
          type: string;
          subtype?: string;
          session_id?: string;
          model?: string;
          duration_ms?: number;
          is_error?: boolean;
          total_cost_usd?: number;
          usage?: unknown;
          /** Coven's relayed harness failure reason on `result` frames. */
          error?: unknown;
          /** Claude Code's own result text; on an is_error result it is
           *  the CLI's failure notice (e.g. a usage limit, #5938). It
           *  feeds the classifiers only and is never rendered. */
          result?: unknown;
          permission_denials?: unknown;
          text?: string;
          message?: {
            model?: unknown;
            content?: Array<{
              type?: string;
              text?: string;
              // tool_use blocks
              id?: string;
              name?: string;
              input?: unknown;
              // tool_result blocks
              tool_use_id?: string;
              content?: unknown;
              is_error?: boolean;
            }>;
          };
        };
        fastTracker?.observe(ev);
        // Coven may synthesize system.init with the forwarded model before
        // launching the downstream harness. Only the validated native
        // assistant envelope below establishes its reported model.
        if (!sshRuntime && localRuntimePlan?.runner === "coven" && ev.type === "system" && ev.subtype === "init") {
          state.replyLaunchId = typeof ev.session_id === "string" && (state.replyLaunchId === undefined || state.replyLaunchId === ev.session_id)
            ? ev.session_id : null;
        }
        if (ev.session_id && !state.sessionId) {
          // Same contract as announceSession (stable-id announce, default
          // title, first-turn stub) for the stream-json protocol path.
          announceSession(ev.session_id);
        }
        if (ev.type === "result") {
          // Claude reports a refused call as a plain error first, and names
          // it only here (#7104).
          if (binding.harness === "claude") {
            for (const id of claudeRefusedCallIds(ev)) {
              const refusedCall = state.toolTracker.envelopeToolRefused(id);
              if (refusedCall) push({ kind: "tool_use", ...refusedCall });
            }
          }
          if (binding.harness === "claude" && countClaudeWriteDenials(ev) > 0 && !state.claudeWriteDenied) {
            state.claudeWriteDenied = true;
            // Name the action and the project, never the path (#7104, #6356).
            const refusal = turnRefusal(runtimeDisplayLabel("claude"), claudeReportedRefusals(ev), refusalContext(), { ended: false });
            const familiarName = binding.display_name?.trim() || body.familiarId;
            const copy = refusal ? refusalCopy(refusal, familiarName) : null;
            const message = refusal
              ? refusalMessage(refusal, familiarName)
              : "The runtime blocked a file or shell action. Review this familiar's project access, then retry.";
            pushProgress("runtime-write-denied", copy?.title ?? "Write blocked by runtime permissions", "error", message);
            push({ kind: "error", code: "write_permission_denied", message, harness: binding.harness, ...(refusal ? { refusal } : {}) });
          }
          const scopeRefusal = writeScopeFile && ev.is_error === true ? claudeWriteScopeRefusal(ev.error) : null;
          if (scopeRefusal) {
            state.claudeScopeRefused = true;
            state.launchFailure = scopeRefusal;
            pushProgress("runtime-write-scope", "Project write access unavailable", "error", scopeRefusal.message);
            push({ kind: "error", ...scopeRefusal, harness: binding.harness });
          }
          // The result event also carries token usage and total cost
          // (CHAT-D12-02). Both are optional and defensively validated —
          // harnesses without billing metadata simply omit them.
          state.result = {
            duration_ms: ev.duration_ms,
            is_error: ev.is_error || state.claudeWriteDenied || state.claudeScopeRefused,
            usage: parseStreamJsonUsage(ev.usage),
            costUsd: parseCostUsd(ev.total_cost_usd),
          };
          if (ev.is_error === false) state.covenCompletedSuccessfulResult = true;
          // Coven relays the harness's own failure reason here (Codex's
          // turn.failed message or its stderr tail) rather than on its
          // stderr. Dropping it reported every relayed Codex failure as
          // "the runtime did not emit an error message" and hid model and
          // adapter evidence from the classifiers below. The raw reason
          // goes to the classifiers only; chat sees a fixed line. Claude
          // output stays excluded, matching the stderr rule.
          const relayedError = ev.is_error === true && binding.harness !== "claude"
            ? covenRelayedRunError(ev.error)
            : null;
          if (relayedError) {
            const cleaned = resolveBackspaces(stripAnsi(relayedError));
            captureCodexAdapterFailure(cleaned);
            recordRelayedError(cleaned);
          }
          // Claude Code repeats its failure notice in the result's own
          // `result` text. Classify the usage-limit verdict from it and
          // discard the text, matching the Claude stderr rule above.
          if (ev.is_error === true && binding.harness === "claude" && typeof ev.result === "string") {
            recordUsageLimit(resolveBackspaces(stripAnsi(ev.result)));
          }
        } else if (
          // `output` belongs to Coven's Windows Codex bridge, not the
          // profile-selected Claude protocol. Let an unexpected Claude
          // output frame reach the compatibility boundary below so its
          // value cannot be rendered or retained in diagnostics.
          binding.harness !== "claude" &&
          ev.type === "output" &&
          typeof ev.text === "string"
        ) {
          // Coven's Windows captured-piped Codex path wraps transcript
          // bytes as stream-json `output` events so stdout remains a
          // valid JSONL protocol. Preserve the original chunk boundaries:
          // AssistantFilter buffers partial lines and exposes only the
          // assistant phase after stripping Codex's startup transcript.
          const cleaned = resolveBackspaces(stripAnsi(ev.text));
          captureCodexAdapterFailure(cleaned);
          recordStdoutErrorTail(cleaned);
          const filtered = state.assistantFilter.push(cleaned);
          if (filtered) {
            state.assistantText += filtered;
            push({ kind: "assistant_chunk", text: filtered });
          }
        } else if (
          // Coven's native stream-json transport represents completed
          // Codex replies as an `assistant` envelope, just like the
          // adapter's direct CLI output.  This is structured assistant
          // content, not raw Codex transcript text, so it must bypass
          // AssistantFilter's marker-phase gate.  Previously only the
          // Claude compatibility branch decoded this shape; a successful
          // Coven Codex reply was therefore discarded and misreported as
          // an empty/authentication failure.
          binding.harness !== "claude" &&
          ev.type === "assistant" &&
          Array.isArray(ev.message?.content)
        ) {
          // Coven sends each Codex agent_message as its own envelope with
          // no trailing newline. Keep the boundary, as the direct
          // `codex exec --json` path does, or consecutive messages run
          // together ("differences.I've loaded", #5945).
          for (const block of ev.message.content) {
            if (block?.type !== "text" || typeof block.text !== "string" || !block.text) continue;
            const text = state.assistantText && !/\s$/.test(state.assistantText) ? `\n${block.text}` : block.text;
            state.assistantText += text;
            push({ kind: "assistant_chunk", text });
          }
        } else if (
          binding.harness === "claude" &&
          claudeCompatibility?.kind === "compatible" &&
          !claudeCompatibility.stale &&
          state.claudeEnvelopeToolsEnabled
        ) {
          // Profile-selected decoding keeps version-specific envelope names
          // outside this route. The shared tracker continues to provide
          // stable ids, hook/envelope deduplication, and persisted state.
          if (hasUnsupportedClaudeToolFrame(ev, claudeCompatibility.profile)) {
            reportClaudeFrameIncompatibility(ev, "unsupported");
            // A partially known envelope is not a verified tool protocol:
            // keep only ordinary assistant text rather than pairing its
            // sibling tool blocks with untrusted frames.
            for (const text of parseClaudeTextOnlyEnvelope(ev)) {
              state.assistantText += text;
              push({ kind: "assistant_chunk", text });
            }
            return;
          }
          // Claude Code stamps CLI-authored text (a usage-limit notice)
          // with model `<synthetic>`. Classify only that text; a model
          // reply that merely quotes the word "limit" is never a verdict.
          let syntheticEnvelope = false;
          for (const claudeEvent of parseClaudeMessageEnvelope(ev, claudeCompatibility.profile)) {
            if (claudeEvent.kind === "model" && claudeEvent.synthetic) {
              syntheticEnvelope = true;
              continue;
            }
            if (claudeEvent.kind === "text" && syntheticEnvelope && withholdSyntheticNotice(claudeEvent.text)) {
              continue;
            }
            if (claudeEvent.kind === "model") {
              responseMetadata.runtimeIdentity = withReportedRuntimeModel(
                responseMetadata.runtimeIdentity ?? runtimeIdentityForLaunch(binding.harness), claudeEvent.model,
              );
              publishRuntimeIdentity();
              const reported = responseMetadata.runtimeIdentity.model;
              state.confirmedModel = reported && selectedModel
                ? modelForCaveFromRuntimeEcho(binding.harness, selectedModel, reported)
                : reported;
            } else if (claudeEvent.kind === "reasoning") {
              observeReasoning(claudeEvent);
            } else if (claudeEvent.kind === "text") {
              state.assistantText += claudeEvent.text;
              push({ kind: "assistant_chunk", text: claudeEvent.text });
            } else if (claudeEvent.kind === "tool-use") {
              boundarySentinel?.observe(claudeEvent.name, claudeEvent.input);
              const toolEv = state.toolTracker.envelopeToolUse(
                claudeEvent.id,
                claudeEvent.name,
                formatToolInputValue(claudeEvent.input),
                state.assistantText.length,
              );
              if (toolEv) push({ kind: "tool_use", ...toolEv });
              const reorderedEnd = state.toolTracker.consumePendingEnvelopeResult(claudeEvent.id);
              if (reorderedEnd) push({ kind: "tool_use", ...reorderedEnd });
            } else {
              const toolEv = state.toolTracker.envelopeToolResult(
                claudeEvent.toolUseId,
                flattenToolResultContent(claudeEvent.content),
                claudeEvent.isError,
              );
              if (toolEv) push({ kind: "tool_use", ...toolEv });
            }
          }
        } else if (
          binding.harness === "claude" &&
          ev.type === "assistant" &&
          Array.isArray(ev.message?.content)
        ) {
          // An unrecognised Claude version must remain useful for ordinary
          // chat. Preserve text-only content, while deliberately refusing
          // to manufacture tool bubbles from an unverified envelope.
          if (!state.claudeFallbackFingerprintLogged) {
            state.claudeFallbackFingerprintLogged = true;
            console.warn("[chat] Claude tool envelope ignored under compatibility fallback", {
              fingerprint: redactedEventFingerprint(ev),
            });
          }
          const synthetic = isSyntheticClaudeEnvelope(ev);
          for (const text of parseClaudeTextOnlyEnvelope(ev)) {
            if (synthetic && withholdSyntheticNotice(text)) continue;
            state.assistantText += text;
            push({ kind: "assistant_chunk", text });
          }
        }
        return;
      } catch {
        // Claude's stream-json frames can contain tool inputs and outputs.
        // A malformed JSONL line must never fall through into the generic
        // stdout/error diagnostics, which would expose that payload when a
        // turn otherwise has no assistant text.
        if (binding.harness === "claude") {
          reportClaudeFrameIncompatibility(line, "malformed");
          return;
        }
        /* fall through to filter */
      }
    }
    const cleaned = resolveBackspaces(stripAnsi(line));
    const trimmed = cleaned.trim();
    // `isJson` requires an object with a closing brace, so malformed
    // object and array JSONL frames reach this path. Treat them like any
    // other malformed stream frame instead of rendering or retaining raw
    // tool payload values in an empty-response diagnostic.
    if (binding.harness === "claude" && (trimmed.startsWith("{") || trimmed.startsWith("["))) {
      reportClaudeFrameIncompatibility(line, "malformed");
      return;
    }
    // Older Hermes versions can print the durable session id to stdout.
    // The current quiet path writes it to stderr (captured separately).
    if (hermesDirect) {
      const hermesSession = trimmed.match(/^Session ID:\s*(\S+)\s*$/i);
      if (hermesSession && !state.sessionId) {
        announceSession(hermesSession[1]);
        return;
      }
    }
    // Snapshot error-looking stdout lines for the empty-response diagnostic.
    captureCodexAdapterFailure(cleaned);
    // Surface tool-use hook lines as structured events so the chat can
    // render a tool block. Hooks are still discarded by AssistantFilter
    // below, so this is purely additive.
    const toolMatch = trimmed.match(TOOL_HOOK_RE);
    // Claude stdout can contain complete tool inputs or outputs, including
    // on unrecognised non-hook lines. Do not retain any Claude stdout in
    // the generic empty-response diagnostic, even when the profile is
    // unavailable and no bubble is emitted.
    if (binding.harness !== "claude") {
      recordStdoutErrorTail(cleaned);
    }
    if (toolMatch && claudeHookEvidenceEnabled) {
      const isPost = trimmed.startsWith("hook: post_tool_use");
      const name = toolMatch[1];
      const rest = (toolMatch[2] ?? "").trim();
      if (!isPost && (binding.harness !== "claude" || state.claudeEnvelopeToolsEnabled)) {
        boundarySentinel?.observe(name, rest);
      }
      const toolEv = isPost
        ? state.toolTracker.hookEnd(
            name,
            formatToolPayload(rest),
            /error|fail|denied|exit(?:[\s_-]*code)?["']?\s*[:=]?\s*[1-9]/i.test(rest),
          )
        : state.toolTracker.hookStart(name, formatToolPayload(rest), state.assistantText.length);
      push({ kind: "tool_use", ...toolEv });
    }
    const filtered = state.assistantFilter.push(cleaned + "\n");
    if (filtered) {
      state.assistantText += filtered;
      push({ kind: "assistant_chunk", text: filtered });
    }
  };
}
