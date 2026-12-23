import { createHash, randomUUID } from "node:crypto";
import type { ToolActivity } from "./chat-activity.ts";
import { projectToolObservation, type ToolObservationContext } from "./server/chat-activity-projection.ts";
import { projectDisplayId, projectDisplayText, rebaseDisplayOffsets } from "./server/chat-display-projection.ts";
import { isKnownToolOutcome, isToolActive, namesRefusal, retainToolStatus, type ToolOutcome, type ToolStatus } from "./chat-tool-state.ts";
import { capToolInputJson } from "./tool-input-cap.ts";

// Tool-call event tracking for the native chat SSE stream.
//
// Two independent sources describe the same tool calls:
//   1. Hook lines on stdout ("hook: pre_tool_use Bash {...}" /
//      "hook: post_tool_use Bash {...}") — only present when the harness has
//      those hooks configured. Pre-hooks report intent, not execution proof.
//   2. stream-json envelopes — assistant messages carry `tool_use` content
//      blocks (native id, name, input) and the follow-up user message carries
//      the matching `tool_result` block (tool_use_id, content).
//
// The tracker turns both into UI-ready events with a stable `id` per call —
// the chat UI upserts tool blocks keyed on `id`, so two events with the same
// id merge into one block. Invariants:
//   - Concurrent same-name calls get DISTINCT ids (per-name FIFO queue of
//     open calls; CHAT-D4-03 was a name-keyed map that merged them).
//   - When hooks and envelopes describe the same call, events are linked to
//     the same id. The first known terminal result wins across both sources
//     (CHAT-D4-04 dedup).
//   - When hooks are absent, envelope blocks alone produce a full
//     requested → settled lifecycle without inventing an execution start.

export type ToolStreamEvent = {
  id: string;
  name: string;
  input?: string;
  output?: string;
  status: ToolStatus;
  durationMs?: number;
  activity?: ToolActivity;
};

/** A tool event as recorded for persistence — ToolStreamEvent plus the
 *  position in the accumulated assistant text where the call started
 *  (mirrors the chat UI's textOffset for chronological interleaving). */
export type RecordedToolEvent = ToolStreamEvent & { textOffset?: number };

/** Live tool payloads are bounded before SSE, tracker retention, and
 * persistence. A local CLI is still an untrusted producer. */
export const LIVE_TOOL_INPUT_CAP = 8_000;
export const LIVE_TOOL_OUTPUT_CAP = 16_000;
export const MAX_PENDING_TOOL_RESULTS = 100;
const MAX_PENDING_TOOL_RESULT_BYTES = 64_000;
const PENDING_TOOL_RESULT_TTL_MS = 60_000;
const MAX_OPEN_ENVELOPE_CALLS = 200;
/** Keep a bounded recent window to suppress terminal-frame retransmits. */
export const MAX_SETTLED_ENVELOPE_IDS = 512;
/** Completed calls retained only for late hook/envelope reconciliation. */
export const MAX_SETTLED_RECONCILIATION_CALLS = 512;
/** A malicious or runaway runtime must not grow the persisted event index forever. */
export const MAX_RECORDED_TOOL_EVENTS = 512;

const UTF8_ENCODER = new TextEncoder();
const UTF8_FATAL_DECODER = new TextDecoder("utf-8", { fatal: true });
const TOOL_PAYLOAD_TRUNCATION_SUFFIX = "\n[tool payload truncated]";
const TOOL_PAYLOAD_TRUNCATION_SUFFIX_BYTES = UTF8_ENCODER.encode(
  TOOL_PAYLOAD_TRUNCATION_SUFFIX,
);

/** Compare full tool inputs without retaining their uncapped contents. */
function toolInputFingerprint(input: string | undefined): string | undefined {
  return input === undefined ? undefined : createHash("sha256").update(input).digest("hex");
}

function utf8Bytes(value: string | undefined): number {
  return value === undefined ? 0 : UTF8_ENCODER.encode(value).byteLength;
}

export function capLiveToolPayload(value: string | undefined, cap: number): string | undefined {
  if (value === undefined) return undefined;
  const encoded = UTF8_ENCODER.encode(value);
  if (encoded.byteLength <= cap) return value;

  const boundedCap = Math.max(0, Math.floor(cap));
  if (boundedCap <= TOOL_PAYLOAD_TRUNCATION_SUFFIX_BYTES.byteLength) {
    return decodeUtf8Prefix(TOOL_PAYLOAD_TRUNCATION_SUFFIX_BYTES, boundedCap);
  }

  const prefixBudget = boundedCap - TOOL_PAYLOAD_TRUNCATION_SUFFIX_BYTES.byteLength;
  const prefix = hasLoneSurrogate(value)
    ? sliceWellFormedUtf16Prefix(value, prefixBudget)
    : decodeUtf8Prefix(encoded, prefixBudget);
  return `${prefix}${TOOL_PAYLOAD_TRUNCATION_SUFFIX}`;
}

/** Project a complete payload before bounding it. Truncating first can remove
 * the credential marker needed by redaction. Incomplete protocol fragments
 * must be withheld by their adapter until a complete value is available. */
function projectLiveToolPayload(value: string | undefined, cap: number): string | undefined {
  if (value === undefined) return undefined;
  if (utf8Bytes(value) > 256 * 1024) return "[tool payload omitted: disclosure limit exceeded]";
  const projected = projectDisplayText(value, { classification: cap === LIVE_TOOL_INPUT_CAP ? "tool-input" : "tool-output", complete: true });
  if (projected === undefined) return "[tool payload omitted: could not safely inspect]";
  if (cap === LIVE_TOOL_INPUT_CAP && utf8Bytes(projected) > cap) {
    // Cut an input's long values, not its JSON: the card reads its file and diff from it.
    return capToolInputJson(projected, cap, utf8Bytes) ?? capLiveToolPayload(projected, cap);
  }
  return capLiveToolPayload(projected, cap);
}

function decodeUtf8Prefix(encoded: Uint8Array, byteLimit: number): string {
  let end = Math.min(encoded.byteLength, byteLimit);
  while (end > 0 && end < encoded.byteLength && (encoded[end]! & 0xc0) === 0x80) {
    end -= 1;
  }
  return UTF8_FATAL_DECODER.decode(encoded.subarray(0, end));
}

function hasLoneSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next < 0xdc00 || next > 0xdfff) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function sliceWellFormedUtf16Prefix(value: string, byteLimit: number): string {
  let bytes = 0;
  let end = 0;

  while (end < value.length) {
    const code = value.charCodeAt(end);
    let codeUnits = 1;
    let codePointBytes: number;
    if (code <= 0x7f) {
      codePointBytes = 1;
    } else if (code <= 0x7ff) {
      codePointBytes = 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(end + 1);
      if (next < 0xdc00 || next > 0xdfff) break;
      codeUnits = 2;
      codePointBytes = 4;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      break;
    } else {
      codePointBytes = 3;
    }
    if (bytes + codePointBytes > byteLimit) break;
    bytes += codePointBytes;
    end += codeUnits;
  }

  return value.slice(0, end);
}

export function toolTextCorrection(
  previous: string,
  next: string,
): { after: number; delta: number } | null {
  if (!previous || previous === next) return null;
  const delta = next.length - previous.length;
  if (!delta) return null;

  let after = 0;
  const commonLength = Math.min(previous.length, next.length);
  while (after < commonLength && previous[after] === next[after]) after += 1;
  return { after, delta };
}

/** Pretty-print a raw JSON payload string; fall back to the raw text. */
export function formatToolPayload(raw: string): string | undefined {
  if (!raw) return undefined;
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

/** Pretty-print an envelope tool_use input value (already-parsed JSON). */
export function formatToolInputValue(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value === "string") return formatToolPayload(value);
  try {
    const text = JSON.stringify(value, null, 2);
    // "{}" carries no information; keep the block input empty instead.
    return text === "{}" ? undefined : text;
  } catch {
    return undefined;
  }
}

/** Flatten a stream-json tool_result content value into display text. */
export function flattenToolResultContent(content: unknown): string | undefined {
  if (content == null) return undefined;
  if (typeof content === "string") return content || undefined;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      if (
        block &&
        typeof block === "object" &&
        (["text", "input_text", "output_text"] as unknown[]).includes(
          (block as { type?: unknown }).type,
        ) &&
        typeof (block as { text?: unknown }).text === "string"
      ) {
        parts.push((block as { text: string }).text);
      }
    }
    // Unknown block kinds (including opaque reasoning, image and provider
    // state) never fall back to serializing the original block array.
    return parts.length ? parts.join("\n") : undefined;
  }
  if (typeof content === "object" && "type" in content) return undefined;
  try {
    return JSON.stringify(content, null, 2);
  } catch {
    return undefined;
  }
}

type OpenCall = {
  /** Stream id used on SSE events — the UI's merge key. */
  id: string;
  name: string;
  startedAt: number;
  /** Native stream-json tool_use id, when known. */
  envelopeId?: string;
  origin: "hook" | "envelope";
  /** A pre_tool_use hook has been paired with this call. */
  hookStarted: boolean;
  /** Distinguishes a real pre hook from a post-only fallback record. */
  preHookObserved: boolean;
  /** Full-input match key for reordered same-name hook/envelope calls. */
  inputFingerprint?: string;
};

/** The two pending streams share eviction and expiry, with independent budgets. */
function pendingToolEnvelopes<T>(now: () => number) {
  const entries = new Map<string, { value: T; bytes: number; receivedAt: number }>();
  let retainedBytes = 0;

  function take(id: string): T | undefined {
    const entry = entries.get(id);
    if (!entry) return;
    entries.delete(id);
    retainedBytes -= entry.bytes;
    return entry.value;
  }

  return {
    has: (id: string) => entries.has(id),
    take,
    prune() {
      const oldestAllowed = now() - PENDING_TOOL_RESULT_TTL_MS;
      for (const [id, entry] of entries) {
        if (entry.receivedAt >= oldestAllowed) break;
        take(id);
      }
    },
    store(id: string, value: T, bytes: number) {
      while (entries.size >= MAX_PENDING_TOOL_RESULTS || retainedBytes + bytes > MAX_PENDING_TOOL_RESULT_BYTES) {
        const oldest = entries.keys().next().value;
        if (!oldest) break;
        take(oldest);
      }
      entries.set(id, { value, bytes, receivedAt: now() });
      retainedBytes += bytes;
    },
  };
}

export class ToolCallTracker {
  private seq = 0;
  /** FIFO queues of OPEN calls per tool name. */
  private open = new Map<string, OpenCall[]>();
  /** Open calls addressable by native envelope tool_use id. */
  private byEnvelopeId = new Map<string, OpenCall>();
  /** Envelope ids whose calls were already settled (dedup tool_result), with
   * the stream id each was recorded under. */
  private settledEnvelopeIds = new Map<string, string>();
  /** Results observed before their matching tool_use block. JSONL transports
   * normally preserve order, but retaining one result prevents an out-of-order
   * pair from leaving a newly announced call running for the whole turn. */
  private pendingEnvelopeResults = pendingToolEnvelopes<{ output: string | undefined; isError: boolean; outcome: ToolOutcome }>(() => this.now());
  /** Progress can race a start frame, but never creates a nameless bubble. */
  private pendingEnvelopeProgress = pendingToolEnvelopes<{ output: string | undefined }>(() => this.now());
  /** A result can reach stdout before its post_tool_use hook line. Keep only
   * calls that did receive a pre hook so that late post hooks update the same
   * record instead of creating a second, orphaned tool bubble. */
  private settledHookCalls = new Map<string, OpenCall[]>();
  /** A reordered stream can settle an envelope-only call before either hook
   * line reaches stdout. Retain that completed call briefly so a late hook can
   * still update its original record instead of creating an orphan bubble. */
  private settledEnvelopeCalls = new Map<string, OpenCall[]>();
  /** Final state of every call this tracker has emitted, by stream id —
   *  insertion-ordered, so snapshot() preserves call order for persistence. */
  private recorded = new Map<string, RecordedToolEvent>();
  /** Bounded reconciliation for a real result arriving after stream loss. */
  private unknownEnvelopeCalls = new Map<string, OpenCall>();
  private readonly now: () => number;
  /** Distinguishes separate harness attempts within one chat turn. Native
   * envelope ids remain the lookup keys; only the UI/persistence ids need the
   * attempt namespace. */
  private readonly idPrefix: string;
  readonly attemptId = randomUUID();
  private readonly observationContext?: ToolObservationContext | (() => ToolObservationContext);

  constructor(now: () => number = Date.now, idPrefix = "", observationContext?: ToolObservationContext | (() => ToolObservationContext)) {
    this.now = now;
    this.idPrefix = idPrefix;
    this.observationContext = observationContext;
  }

  private streamId(id: string): string {
    return `${this.idPrefix}${projectDisplayId(id)}`;
  }

  private queueFor(name: string): OpenCall[] {
    let q = this.open.get(name);
    if (!q) {
      q = [];
      this.open.set(name, q);
    }
    return q;
  }

  private settle(call: OpenCall): void {
    const q = this.open.get(call.name);
    if (q) {
      const idx = q.indexOf(call);
      if (idx >= 0) q.splice(idx, 1);
      if (q.length === 0) this.open.delete(call.name);
    }
    if (call.envelopeId) {
      this.byEnvelopeId.delete(call.envelopeId);
      this.rememberSettledEnvelopeId(call.envelopeId, call.id);
    }
  }

  private rememberSettledEnvelopeId(id: string, streamId: string): void {
    // Map iteration preserves insertion order. Refresh a retransmitted id and
    // evict the oldest terminal id before the tracker can grow for a long run.
    this.settledEnvelopeIds.delete(id);
    while (this.settledEnvelopeIds.size >= MAX_SETTLED_ENVELOPE_IDS) {
      const oldest = this.settledEnvelopeIds.keys().next().value;
      if (oldest === undefined) break;
      this.settledEnvelopeIds.delete(oldest);
    }
    this.settledEnvelopeIds.set(id, streamId);
  }

  private rememberSettledHookCall(call: OpenCall): void {
    if (!call.hookStarted) return;
    const queue = this.settledHookCalls.get(call.name) ?? [];
    if (queue.includes(call)) return;
    queue.push(call);
    const MAX_RECONCILE_CALLS_PER_NAME = 25;
    while (queue.length > MAX_RECONCILE_CALLS_PER_NAME) queue.shift();
    this.settledHookCalls.set(call.name, queue);
    this.trimSettledReconciliationCalls(this.settledHookCalls);
  }

  private takeSettledHookCall(name: string, unlinkedOnly = false, input?: string): OpenCall | undefined {
    const queue = this.settledHookCalls.get(name);
    const inputFingerprint = toolInputFingerprint(input);
    const index = unlinkedOnly
      // A late assistant envelope without a matching normalized input cannot
      // be proven to describe an earlier completed pre/post hook. Pairing it
      // by name alone would make the next same-name invocation disappear.
      // A post-only hook is the exception: it has no pre-hook input to match,
      // so retain the existing reconciliation behavior for that hook variant.
      ? queue?.findIndex((call) => {
          if (call.envelopeId) return false;
          return call.preHookObserved
            ? inputFingerprint !== undefined && (call.inputFingerprint === undefined || call.inputFingerprint === inputFingerprint)
            : call.inputFingerprint === undefined || call.inputFingerprint === inputFingerprint;
        }) ?? -1
      : 0;
    const call = index >= 0 ? queue?.splice(index, 1)[0] : undefined;
    if (queue?.length === 0) this.settledHookCalls.delete(name);
    return call;
  }

  /** A post hook can race ahead of its pre hook after an envelope has already
   * settled. The post has already supplied the terminal status, so this only
   * lets the delayed pre attach to that record; it must never reopen it. */
  private takePostBeforePreEnvelopeCall(name: string, input?: string): OpenCall | undefined {
    const queue = this.settledHookCalls.get(name);
    const inputFingerprint = toolInputFingerprint(input);
    const index = queue?.findIndex((call) => {
      if (!call.envelopeId || call.preHookObserved) return false;
      return inputFingerprint === undefined || call.inputFingerprint === undefined || call.inputFingerprint === inputFingerprint;
    }) ?? -1;
    const call = index >= 0 ? queue?.splice(index, 1)[0] : undefined;
    if (queue?.length === 0) this.settledHookCalls.delete(name);
    return call;
  }

  private rememberSettledEnvelopeCall(call: OpenCall): void {
    if (call.origin !== "envelope" || call.hookStarted) return;
    const queue = this.settledEnvelopeCalls.get(call.name) ?? [];
    if (queue.includes(call)) return;
    queue.push(call);
    this.settledEnvelopeCalls.set(call.name, queue);
    this.trimSettledReconciliationCalls(this.settledEnvelopeCalls);
  }

  private trimSettledReconciliationCalls(calls: Map<string, OpenCall[]>): void {
    let retained = 0;
    for (const queue of calls.values()) retained += queue.length;
    while (retained > MAX_SETTLED_RECONCILIATION_CALLS) {
      const oldest = calls.entries().next().value as [string, OpenCall[]] | undefined;
      if (!oldest) break;
      const [name, queue] = oldest;
      queue.shift();
      retained -= 1;
      if (queue.length === 0) calls.delete(name);
    }
  }

  private takeSettledEnvelopeCall(name: string, input?: string): OpenCall | undefined {
    const queue = this.settledEnvelopeCalls.get(name);
    const inputFingerprint = toolInputFingerprint(input);
    // A completed envelope is retained only to reconcile a late hook. Do not
    // let it absorb a later same-name invocation whose input proves it is a
    // different call; that would overwrite the completed call with the later
    // hook's output and leave the actual envelope call orphaned.
    const index = inputFingerprint === undefined
      ? 0
      : queue?.findIndex((call) =>
          call.inputFingerprint === undefined || call.inputFingerprint === inputFingerprint,
        ) ?? -1;
    const call = index >= 0 ? queue?.splice(index, 1)[0] : undefined;
    if (queue?.length === 0) this.settledEnvelopeCalls.delete(name);
    return call;
  }

  private record(ev: ToolStreamEvent, textOffset?: number, source: ToolActivity["source"] = "runtime-report"): void {
    ev.name = projectDisplayText(ev.name, { classification: "tool-name", complete: true })?.slice(0, 512) || "Tool";
    const previous = this.recorded.get(ev.id);
    const status = retainToolStatus(previous?.status, ev.status);
    if (previous && (isKnownToolOutcome(previous.status) || status !== ev.status)) {
      // Apply the same projection to the emitted event and the saved record.
      // Late hooks may add missing arguments, but cannot rewrite an outcome.
      if ("output" in ev || status !== ev.status) ev.output = previous.output;
      if ("durationMs" in ev || status !== ev.status) ev.durationMs = previous.durationMs;
      ev.status = status;
    }
    if (this.observationContext) {
      ev.activity = projectToolObservation({
        context: typeof this.observationContext === "function" ? this.observationContext() : this.observationContext,
        attemptId: this.attemptId, callId: ev.id, status: ev.status, source,
        now: this.now(), previous: previous?.activity,
      });
    }
    const bounded: ToolStreamEvent = {
      ...ev,
      ...(ev.input !== undefined ? { input: capLiveToolPayload(ev.input, LIVE_TOOL_INPUT_CAP) } : {}),
      ...(ev.output !== undefined ? { output: capLiveToolPayload(ev.output, LIVE_TOOL_OUTPUT_CAP) } : {}),
    };
    const prev = this.recorded.get(ev.id);
    if (!prev) {
      if (this.recorded.size >= MAX_RECORDED_TOOL_EVENTS) return;
      this.recorded.set(ev.id, {
        ...bounded,
        ...(textOffset !== undefined ? { textOffset } : {}),
      });
      return;
    }
    // End events merge into the start record; the first textOffset and the
    // original input win (mirrors the chat UI's upsert-by-id semantics).
    this.recorded.set(ev.id, {
      ...prev,
      ...bounded,
      input: prev.input ?? bounded.input,
      ...(prev.textOffset !== undefined
        ? { textOffset: prev.textOffset }
        : textOffset !== undefined
          ? { textOffset }
          : {}),
    });
  }

  /** Final ordered tool list for persistence into the saved turn. */
  snapshot(): RecordedToolEvent[] {
    return Array.from(this.recorded.values());
  }

  /** Settle every call still open when a harness attempt ends. The client only
   * receives incremental SSE events, so persistence-time coercion alone would
   * leave a live tool chip spinning until the conversation is reloaded. */
  settleUnfinished(output = "[tool did not settle before the turn ended]"): ToolStreamEvent[] {
    const unfinished = Array.from(this.open.values()).flat();
    const settled: ToolStreamEvent[] = [];
    for (const call of unfinished) {
      const ev: ToolStreamEvent = {
        id: call.id,
        name: call.name,
        output: projectLiveToolPayload(output, LIVE_TOOL_OUTPUT_CAP),
        status: "unknown",
        durationMs: this.now() - call.startedAt,
      };
      this.settle(call);
      this.rememberUnknownEnvelopeCall(call);
      this.rememberSettledHookCall(call);
      this.rememberSettledEnvelopeCall(call);
      this.record(ev, undefined, "application");
      settled.push(ev);
    }
    return settled;
  }

  /** Settle a call its runtime reported finished but that may not have run
   * (#7104): AGY reports DONE for calls cut short by a refusal in the same
   * batch. The outcome is Cave's inference, so it stays unknown and carries
   * the reason, like a call that never settled. */
  envelopeToolUnconfirmed(toolUseId: string, note: string): ToolStreamEvent | null {
    const call = this.byEnvelopeId.get(toolUseId);
    if (!call || this.settledEnvelopeIds.has(toolUseId)) return null;
    const ev: ToolStreamEvent = {
      id: call.id,
      name: call.name,
      output: projectLiveToolPayload(note, LIVE_TOOL_OUTPUT_CAP),
      status: "unknown",
      durationMs: this.now() - call.startedAt,
    };
    this.settle(call);
    this.rememberUnknownEnvelopeCall(call);
    this.rememberSettledHookCall(call);
    this.rememberSettledEnvelopeCall(call);
    this.record(ev, undefined, "application");
    return ev;
  }

  /** Shift tool positions after an authoritative stream-text correction. */
  rebaseTextOffsets(after: number, delta: number): void {
    rebaseDisplayOffsets(this.recorded, after, delta);
  }

  private rememberUnknownEnvelopeCall(call: OpenCall): void {
    if (!call.envelopeId) return;
    while (this.unknownEnvelopeCalls.size >= MAX_RECORDED_TOOL_EVENTS) {
      const oldest = this.unknownEnvelopeCalls.keys().next().value;
      if (oldest === undefined) break;
      this.unknownEnvelopeCalls.delete(oldest);
    }
    this.unknownEnvelopeCalls.set(call.envelopeId, call);
  }

  /** A pre hook reports intent; it may precede authorization or execution. */
  hookStart(name: string, input?: string, textOffset?: number): ToolStreamEvent {
    const queue = this.queueFor(name);
    // The envelope may have announced this call first (assistant message
    // flushes before the tool executes). Claim the oldest unclaimed
    // envelope-announced call of this name so both sources share one id.
    const unclaimedEnvelopeCalls = queue.filter((c) => c.origin === "envelope" && !c.hookStarted);
    // The hook side can be reordered too. When two same-name envelopes have
    // already arrived, match the hook's normalized input before falling back
    // to FIFO; otherwise the completed output can be recorded on the other
    // call's stable id.
    const inputFingerprint = toolInputFingerprint(input);
    const liveInput = projectLiveToolPayload(input, LIVE_TOOL_INPUT_CAP);
    const claim = inputFingerprint === undefined
      ? unclaimedEnvelopeCalls[0]
      : unclaimedEnvelopeCalls.find((c) => c.inputFingerprint === inputFingerprint)
        ?? unclaimedEnvelopeCalls[0];
    if (claim) {
      claim.hookStarted = true;
      claim.preHookObserved = true;
      // `hookEnd` has no native id and pairs in pre-hook arrival order. Move
      // a claimed envelope behind earlier claimed calls so envelope arrival
      // order cannot change that FIFO pairing.
      const claimIndex = queue.indexOf(claim);
      if (claimIndex >= 0) {
        queue.splice(claimIndex, 1);
        queue.push(claim);
      }
      const ev: ToolStreamEvent = { id: claim.id, name, input: liveInput, status: "requested" };
      this.record(ev, textOffset, "hook-report");
      return ev;
    }
    const settledEnvelopeCall = this.takeSettledEnvelopeCall(name, input);
    if (settledEnvelopeCall) {
      // Reconcile the delayed pre without reopening the completed call.
      settledEnvelopeCall.hookStarted = true;
      settledEnvelopeCall.preHookObserved = true;
      this.rememberSettledHookCall(settledEnvelopeCall);
      const ev: ToolStreamEvent = { id: settledEnvelopeCall.id, name, input: liveInput, status: "requested" };
      this.record(ev, textOffset, "hook-report");
      return ev;
    }
    const postBeforePreCall = this.takePostBeforePreEnvelopeCall(name, input);
    if (postBeforePreCall) {
      // A post hook already made this record terminal. Preserve its output and
      // duration instead of emitting a new running bubble that can never see
      // the earlier post hook and would be failed at turn end.
      postBeforePreCall.hookStarted = true;
      postBeforePreCall.preHookObserved = true;
      const previous = this.recorded.get(postBeforePreCall.id);
      const ev: ToolStreamEvent = {
        id: postBeforePreCall.id,
        name,
        input: liveInput,
        status: previous?.status ?? "ok",
        ...(previous?.durationMs !== undefined ? { durationMs: previous.durationMs } : {}),
      };
      this.record(ev, textOffset, "hook-report");
      return ev;
    }
    this.seq += 1;
    const call: OpenCall = {
      id: this.streamId(`tool-${this.seq}-${name}`),
      name,
      startedAt: this.now(),
      origin: "hook",
      hookStarted: true,
      preHookObserved: true,
      inputFingerprint,
    };
    queue.push(call);
    const ev: ToolStreamEvent = { id: call.id, name, input: liveInput, status: "requested" };
    this.record(ev, textOffset, "hook-report");
    return ev;
  }

  /** post_tool_use hook line: the OLDEST open hook-started call completed. */
  hookEnd(name: string, output: string | undefined, isError: boolean): ToolStreamEvent {
    const queue = this.open.get(name);
    const liveOutput = projectLiveToolPayload(output, LIVE_TOOL_OUTPUT_CAP);
    // FIFO pairing: a post matches the oldest open pre of the same name.
    // Fall back to the oldest envelope-only call (post-hook-only harnesses).
    const hookStartedCall = queue?.find((c) => c.hookStarted);
    // Claude's stdout can deliver the user tool_result before the post hook.
    // Prefer that already-settled pre-hook call over an unrelated envelope-only
    // call of the same name, preserving the hook's output and timing on its
    // original stream id.
    const call = hookStartedCall
      ?? this.takeSettledHookCall(name)
      ?? this.takeSettledEnvelopeCall(name)
      ?? queue?.[0];
    const status = isError ? "error" : "ok";
    if (!call) {
      // Post without any open call: surface it under a fresh id, but retain
      // the completed hook claim so a delayed assistant envelope can attach
      // its native id instead of creating a duplicate bubble.
      this.seq += 1;
      const completedHook: OpenCall = {
        id: this.streamId(`tool-${this.seq}-${name}`),
        name,
        startedAt: this.now(),
        origin: "hook",
        hookStarted: true,
        preHookObserved: false,
      };
      this.rememberSettledHookCall(completedHook);
      const ev: ToolStreamEvent = { id: completedHook.id, name, output: liveOutput, status };
      this.record(ev, undefined, "hook-report");
      return ev;
    }
    const durationMs = this.now() - call.startedAt;
    // A post hook proves the execution existed even when its pre hook is
    // buffered behind the terminal envelope. Mark it as hook-originated so we
    // retain the terminal record for that delayed pre instead of spawning a
    // second call later.
    call.hookStarted = true;
    this.settle(call);
    if (call.envelopeId) this.unknownEnvelopeCalls.delete(call.envelopeId);
    // A delayed assistant envelope can arrive after a complete pre/post hook
    // pair. Retain hook-only completions long enough to link that native id
    // rather than rendering a second tool bubble for the same execution.
    if (!call.envelopeId || !call.preHookObserved) this.rememberSettledHookCall(call);
    const ev: ToolStreamEvent = { id: call.id, name, output: liveOutput, status, durationMs };
    this.record(ev, undefined, "hook-report");
    return ev;
  }

  /**
   * stream-json assistant `tool_use` block. Returns an event when the call is
   * new; returns null when a hook already announced it (the native id is
   * linked to the hook's id instead, so later tool_result blocks dedup).
   */
  envelopeToolUse(id: string, name: string, input?: string, textOffset?: number): ToolStreamEvent | null {
    this.pendingEnvelopeResults.prune();
    this.pendingEnvelopeProgress.prune();
    // The recent-id window is bounded, but a duplicate start for an already
    // recorded call must never reopen that terminal UI record after the window
    // evicts its id. `recorded` is itself bounded and retains every emitted
    // call in its window, so it also provides a stable deduplication boundary.
    if (
      utf8Bytes(id) > 512 ||
      utf8Bytes(name) > 512 ||
      this.byEnvelopeId.has(id) ||
      this.settledEnvelopeIds.has(id) ||
      this.recorded.has(this.streamId(id))
    ) return null;
    if (this.byEnvelopeId.size >= MAX_OPEN_ENVELOPE_CALLS) return null;
    const queue = this.queueFor(name);
    const inputFingerprint = toolInputFingerprint(input);
    // A hook pre may have surfaced this call already under a minted id. Link
    // the native id to the oldest unlinked hook call rather than emitting a
    // duplicate block; the first known terminal result wins.
    const unlinkedHookCalls = queue.filter((c) => c.origin === "hook" && !c.envelopeId);
    // When concurrent same-name hooks arrive before their assistant envelopes,
    // FIFO alone can link the second envelope to the first execution. The hook
    // and envelope inputs are both normalized for display, so use an exact
    // input match when it is available; retain FIFO only when the transport
    // omitted (or cannot distinguish by) the input.
    const hookCall = inputFingerprint === undefined
      ? unlinkedHookCalls[0]
      : unlinkedHookCalls.find((c) => c.inputFingerprint === inputFingerprint) ?? unlinkedHookCalls[0];
    if (hookCall) {
      hookCall.envelopeId = id;
      hookCall.inputFingerprint ??= inputFingerprint;
      this.byEnvelopeId.set(id, hookCall);
      const prev = this.recorded.get(hookCall.id);
      if (prev && prev.input === undefined && input !== undefined) {
        const ev: ToolStreamEvent = {
          id: hookCall.id,
          name,
          input: projectLiveToolPayload(input, LIVE_TOOL_INPUT_CAP),
          status: prev.status,
        };
        this.record(ev);
        // The hook was already rendered without an input. Emit this bounded
        // update so the live bubble receives the envelope input too.
        return ev;
      }
      return null;
    }
    // Hooks and JSONL normally share stdout ordering, but buffered transports
    // can flush a complete pre/post pair before the assistant tool_use frame.
    // The hook result/timing are already authoritative; attach the native id
    // and suppress its later tool_result instead of creating a second record.
    const settledHookCall = this.takeSettledHookCall(name, true, input);
    if (settledHookCall) {
      settledHookCall.envelopeId = id;
      settledHookCall.inputFingerprint ??= inputFingerprint;
      this.rememberSettledEnvelopeId(id, settledHookCall.id);
      this.pendingEnvelopeResults.take(id);
      const prev = this.recorded.get(settledHookCall.id);
      if (prev && prev.input === undefined && input !== undefined) {
        const ev: ToolStreamEvent = {
          id: settledHookCall.id,
          name,
          input: projectLiveToolPayload(input, LIVE_TOOL_INPUT_CAP),
          status: prev.status,
          ...(prev.durationMs !== undefined ? { durationMs: prev.durationMs } : {}),
        };
        this.record(ev);
        // A completed hook remains completed; this is only the late input
        // update for the already-rendered bubble.
        return ev;
      }
      return null;
    }
    const call: OpenCall = {
      id: this.streamId(id),
      name,
      startedAt: this.now(),
      envelopeId: id,
      origin: "envelope",
      hookStarted: false,
      preHookObserved: false,
      inputFingerprint,
    };
    queue.push(call);
    this.byEnvelopeId.set(id, call);
    const ev: ToolStreamEvent = { id: call.id, name, input: projectLiveToolPayload(input, LIVE_TOOL_INPUT_CAP), status: "requested" };
    this.record(ev, textOffset);
    return ev;
  }

  /** Only adapters with an observed execution-start frame use this path. */
  envelopeToolStart(id: string, name: string, input?: string, textOffset?: number): ToolStreamEvent | null {
    const announced = this.envelopeToolUse(id, name, input, textOffset);
    const call = this.byEnvelopeId.get(id);
    if (!call) return announced;
    const previous = this.recorded.get(call.id);
    if (previous?.status !== "requested" && previous?.status !== "approval-requested") return announced;
    const event: ToolStreamEvent = {
      id: call.id,
      name: call.name,
      ...(input !== undefined ? { input: projectLiveToolPayload(input, LIVE_TOOL_INPUT_CAP) } : {}),
      status: "running",
    };
    this.record(event, textOffset);
    return event;
  }

  /** A supported adapter may report a pending approval/cancellation for an
   * existing call. This records a request, never authorization or completion.
   * Unknown IDs cannot create calls or acquire execution evidence. */
  envelopeToolRequestState(toolUseId: string, status: "approval-requested" | "cancel-requested"): ToolStreamEvent | null {
    const call = this.byEnvelopeId.get(toolUseId);
    if (!call) return null;
    const previous = this.recorded.get(call.id);
    if (!previous || isKnownToolOutcome(previous.status)) return null;
    // Approval precedes execution; a late request must not erase a start.
    if (status === "approval-requested" && previous.activity?.executionObservedAt != null) return null;
    if (status === "approval-requested" && previous.status === "running") return null;
    const event: ToolStreamEvent = { id: call.id, name: call.name, status };
    this.record(event);
    return event;
  }

  /** Settle a result that arrived before its start, once the id is known. */
  consumePendingEnvelopeResult(toolUseId: string): ToolStreamEvent | null {
    this.pendingEnvelopeResults.prune();
    const pending = this.pendingEnvelopeResults.take(toolUseId);
    if (!pending) return null;
    return this.envelopeToolResult(toolUseId, pending.output, pending.isError, pending.outcome);
  }

  /** Apply the most recent reordered progress update after a tool start. */
  consumePendingEnvelopeProgress(toolUseId: string): ToolStreamEvent | null {
    this.pendingEnvelopeProgress.prune();
    const pending = this.pendingEnvelopeProgress.take(toolUseId);
    if (!pending) return null;
    return this.envelopeToolProgress(toolUseId, pending.output);
  }

  /**
   * A nonterminal tool update shares the running bubble's stable id. Progress
   * without a start is retained briefly for a genuine reordered stream, but
   * cannot create a nameless or permanently running bubble on its own.
   */
  envelopeToolProgress(toolUseId: string, output: string | undefined): ToolStreamEvent | null {
    this.pendingEnvelopeProgress.prune();
    if (utf8Bytes(toolUseId) > 512 || this.settledEnvelopeIds.has(toolUseId)) return null;
    const boundedOutput = projectDisplayText(output, { classification: "tool-output", complete: false });
    const pendingBytes = utf8Bytes(boundedOutput);
    const call = this.byEnvelopeId.get(toolUseId);
    if (!call) {
      if (pendingBytes > MAX_PENDING_TOOL_RESULT_BYTES) return null;
      this.pendingEnvelopeProgress.take(toolUseId);
      this.pendingEnvelopeProgress.store(toolUseId, { output: boundedOutput }, pendingBytes);
      return null;
    }
    const ev: ToolStreamEvent = { id: call.id, name: call.name, output: boundedOutput, status: "running" };
    this.record(ev);
    return ev;
  }

  /**
   * Updates an already-announced native tool call as its input becomes
   * available. Responses-style protocols may announce an empty function call
   * and stream its arguments afterwards; keep the same UI/persistence id
   * rather than creating a second bubble or retaining a partial payload.
   */
  envelopeToolInput(toolUseId: string, input: string | undefined): ToolStreamEvent | null {
    if (input === undefined || this.settledEnvelopeIds.has(toolUseId)) return null;
    const call = this.byEnvelopeId.get(toolUseId);
    if (!call) return null;
    const boundedInput = projectLiveToolPayload(input, LIVE_TOOL_INPUT_CAP);
    const prev = this.recorded.get(call.id);
    const ev: ToolStreamEvent = { id: call.id, name: call.name, input: boundedInput, status: prev?.status ?? "requested" };
    if (prev) {
      this.record(ev);
      this.recorded.set(call.id, { ...prev, ...ev, input: boundedInput });
    } else {
      this.record(ev);
    }
    return ev;
  }

  /**
   * Marks every currently open call's outcome unknown. A stream can terminate
   * after announcing a function call but before its execution/result event;
   * emit final updates so the live UI never retains a permanent spinner and
   * persistence matches what the user saw.
   */
  failOpenCalls(output = "[tool did not settle before the stream ended]"): ToolStreamEvent[] {
    return this.settleUnfinished(output);
  }

  /**
   * stream-json `tool_result` block (from the follow-up user message).
   * Returns null when the matching call was already settled by a post hook
   * (the first terminal output and duration win). A result before its start is
   * retained by native id until the start frame arrives, avoiding a silently
   * stuck/missing bubble after a reconnect or reordered JSONL flush.
   */
  envelopeToolResult(
    toolUseId: string,
    output: string | undefined,
    isError: boolean,
    outcome: ToolOutcome = isError ? "error" : "ok",
    /** The runtime's own measurement, for one that reports a call only once. */
    reportedMs?: number,
  ): ToolStreamEvent | null {
    this.pendingEnvelopeResults.prune();
    if (utf8Bytes(toolUseId) > 512 || (this.settledEnvelopeIds.has(toolUseId) && !this.unknownEnvelopeCalls.has(toolUseId))) return null;
    const boundedOutput = projectLiveToolPayload(output, LIVE_TOOL_OUTPUT_CAP);
    const pendingBytes = utf8Bytes(boundedOutput);
    const call = this.byEnvelopeId.get(toolUseId) ?? this.unknownEnvelopeCalls.get(toolUseId);
    if (!call) {
      // A malformed stream must not turn arbitrary unmatched ids into an
      // unbounded in-memory buffer. Retain a small FIFO window for genuine
      // reorderings; the start event remains the authority for rendering.
      // The first terminal frame wins just like an already-settled result;
      // retransmits before the start frame must not replace its output.
      if (this.pendingEnvelopeResults.has(toolUseId) || pendingBytes > MAX_PENDING_TOOL_RESULT_BYTES) return null;
      this.pendingEnvelopeResults.store(toolUseId, { output: boundedOutput, isError, outcome }, pendingBytes);
      return null;
    }
    const durationMs = reportedMs ?? this.now() - call.startedAt;
    this.unknownEnvelopeCalls.delete(toolUseId);
    this.rememberSettledHookCall(call);
    this.rememberSettledEnvelopeCall(call);
    this.settle(call);
    const ev: ToolStreamEvent = {
      id: call.id,
      name: call.name,
      input: this.recorded.get(call.id)?.input,
      output: boundedOutput,
      status: outcome,
      durationMs,
    };
    this.record(ev);
    return ev;
  }

  /**
   * The runtime's own record says it refused this call. Settles a call that is
   * still open, or corrects one the runtime had reported as an error. A call
   * that finished, or an id this stream never announced, is left alone.
   */
  envelopeToolRefused(toolUseId: string): ToolStreamEvent | null {
    if (this.hasOpenEnvelopeCall(toolUseId)) return this.envelopeToolResult(toolUseId, undefined, true, "rejected");
    const id = this.settledEnvelopeIds.get(toolUseId);
    const previous = id === undefined ? undefined : this.recorded.get(id);
    if (!previous || !namesRefusal(previous.status, "rejected")) return null;
    const event: ToolStreamEvent = { id: previous.id, name: previous.name, status: "rejected" };
    this.record(event);
    return event;
  }

  /** True while an envelope call has started and not yet settled. */
  hasOpenEnvelopeCall(id: string): boolean {
    return this.byEnvelopeId.has(id) && !this.settledEnvelopeIds.has(id);
  }

  /** True after an envelope completion has already been recorded. */
  hasSettledEnvelopeId(id: string): boolean {
    return this.settledEnvelopeIds.has(id);
  }
}

/** Caps for persisted tool payloads — chips are tiny; expandable payloads are
 *  what can grow a conversation file. Output keeps the tail (the end of a log
 *  is where errors live); input keeps the head (commands lead with intent). */
export const PERSIST_INPUT_CAP = 2_000;
export const PERSIST_OUTPUT_CAP = 4_000;

function persistedToolInput(input: string): string {
  if (input.length <= PERSIST_INPUT_CAP) return input;
  return capToolInputJson(input, PERSIST_INPUT_CAP) ?? input.slice(0, PERSIST_INPUT_CAP);
}

/**
 * Shape a tracker snapshot for the saved ChatTurn.
 *
 * - `leadingTrim`: the saved turn text is `assistantText.trim()`, so offsets
 *   stamped against the untrimmed stream shift left by the leading-whitespace
 *   length (clamped at 0).
 * - Unresolved calls become unknown; turn completion cannot prove an outcome.
 * - Returns undefined when there is nothing to persist (no `tools: []` noise).
 */
export function toPersistedTools(
  events: RecordedToolEvent[],
  leadingTrim: number,
): RecordedToolEvent[] | undefined {
  if (events.length === 0) return undefined;
  return events.map((ev) => {
    const stillRunning = isToolActive(ev.status);
    const output = stillRunning
      ? `${ev.output ? `${ev.output}\n` : ""}[tool did not settle before the turn ended]`
      : ev.output;
    return {
      id: ev.id,
      name: ev.name,
      status: stillRunning ? "unknown" : ev.status,
      ...(ev.input !== undefined ? { input: persistedToolInput(ev.input) } : {}),
      ...(output !== undefined ? { output: output.slice(-PERSIST_OUTPUT_CAP) } : {}),
      ...(ev.durationMs !== undefined ? { durationMs: ev.durationMs } : {}),
      ...(ev.activity ? { activity: stillRunning ? { ...ev.activity, phase: "unknown" as const, source: "application" as const } : ev.activity } : {}),
      ...(ev.textOffset !== undefined
        ? { textOffset: Math.max(0, ev.textOffset - leadingTrim) }
        : {}),
    };
  });
}
