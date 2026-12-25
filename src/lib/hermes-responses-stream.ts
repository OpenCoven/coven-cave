import { cleanModelId } from "./chat-model-state.ts";
// Hermes Agent Responses API stream compatibility.
//
// Hermes exposes a documented OpenAI-compatible Responses SSE endpoint.  The
// CLI's quiet mode intentionally suppresses its terminal tool previews, so a
// parser for terminal decoration would be both lossy and version-fragile.
// This module is deliberately small and defensive: it accepts the stable
// Responses event vocabulary plus Hermes's documented `hermes.tool.progress`
// extension, ignores unfamiliar frames, and never invents a tool call from
// incomplete data.  The normalised events are fed to ToolCallTracker by the
// chat route, retaining Cave's stable-id, persistence, and resume semantics.

export type HermesResponsesEvent =
  | { kind: "text"; text: string }
  | { kind: "reasoning"; id: string; phase: "running" | "complete" | "unavailable"; text?: string }
  | { kind: "tool_start"; id: string; name: string; input?: unknown; itemId?: string; executionObserved?: true }
  | { kind: "tool_input"; id?: string; itemId?: string; input: string; isFinal: boolean }
  | { kind: "tool_end"; id: string; output?: unknown; isError: boolean; outcome?: "rejected" }
  | { kind: "session"; id: string }
  | { kind: "done"; isError: boolean; model?: string; id?: string; message?: string; invalidPreviousResponseId?: boolean }
  | { kind: "error"; message: string; invalidPreviousResponseId?: boolean }
  | { kind: "ignore" };

type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as RecordValue
    : null;
}

function string(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function responseId(value: unknown): string | undefined {
  const root = record(value);
  const id = string(root?.response_id) ?? string(record(root?.response)?.id) ?? string(root?.id);
  return id && isSafeHermesResponseId(id) ? id : undefined;
}

/** Response ids become Cave conversation ids for first API turns, so they
 * must be safe to use as a local transcript filename. */
export function isSafeHermesResponseId(id: string): boolean {
  return id.length <= 240 && id !== "." && id !== ".." && !/[\\/\0]/.test(id);
}

function hasUnsafeResponseId(value: unknown): boolean {
  const root = record(value);
  const id = string(root?.response_id) ?? string(record(root?.response)?.id) ?? string(root?.id);
  return Boolean(id && !isSafeHermesResponseId(id));
}

function toolId(value: RecordValue): string | undefined {
  const item = record(value.item);
  return string(value.call_id) ?? string(value.tool_call_id) ?? string(value.toolCallId) ??
    string(item?.call_id) ?? string(item?.id);
}

function toolItemId(value: RecordValue): string | undefined {
  const item = record(value.item);
  return string(value.item_id) ?? string(item?.id);
}

function toolName(value: RecordValue): string | undefined {
  const item = record(value.item);
  return string(value.name) ?? string(value.tool_name) ?? string(value.tool) ??
    string(item?.name) ?? string(item?.tool_name);
}

function toolInput(value: RecordValue): unknown {
  const item = record(value.item);
  const input = value.arguments ?? value.input ?? item?.arguments ?? item?.input;
  // Function-call items can be announced with a partial JSON argument string.
  // Keep the call visible, but withhold partial values until the final snapshot.
  return typeof input === "string" && input && !completeJson(input) ? undefined : input;
}

function completeJson(input: string): boolean {
  try { JSON.parse(input); return true; } catch { return false; }
}

function toolOutput(value: RecordValue): unknown {
  const item = record(value.item);
  return value.output ?? value.result ?? item?.output ?? item?.result ?? item?.error ?? value.error;
}

function toolFailed(value: RecordValue, item: RecordValue | null): boolean {
  const failedStatuses = new Set(["error", "failed"]);
  const hasError = (error: unknown) => error !== undefined && error !== null && error !== false;
  return hasError(value.error) || hasError(item?.error) ||
    failedStatuses.has(string(value.status) ?? "") ||
    failedStatuses.has(string(item?.status) ?? "");
}

/** The JSON object a Hermes tool returned, as text or one text block. */
function toolResultObject(output: unknown): RecordValue | null {
  const text = typeof output === "string" ? output
    : Array.isArray(output) && output.length === 1 ? string(record(output[0])?.text) : undefined;
  if (!text?.trimStart().startsWith("{")) return record(output);
  try { return record(JSON.parse(text)); } catch { return null; }
}

/**
 * Hermes marks every call "completed", even one it refused or that failed, so
 * the status alone would call them all successful (#7104). Its tools return a
 * JSON object, judged here the way Hermes judges it (agent/display.py
 * `_detect_tool_failure`): by its own top-level fields, never by text inside
 * them. Anything else is only as good as the reported status.
 */
function toolEnd(id: string, value: RecordValue, item: RecordValue | null): Extract<HermesResponsesEvent, { kind: "tool_end" }> {
  const output = toolOutput(value);
  const result = toolResultObject(output);
  if (result && (result.status === "blocked" || result.declined === true || result.guardrail_refusal === true)) {
    return { kind: "tool_end", id, output, isError: true, outcome: "rejected" };
  }
  const exitCode = result?.exit_code;
  const resultFailed = result !== null && (
    (typeof exitCode === "number" && exitCode !== 0) ||
    result.success === false || Boolean(result.error) ||
    result.status === "failed" || result.status === "error");
  return { kind: "tool_end", id, output, isError: resultFailed || toolFailed(value, item) };
}

function knownToolOutcome(value: RecordValue, item: RecordValue | null): boolean {
  return [value.status, item?.status].every((status) => status === undefined ||
    typeof status === "string" && ["completed", "complete", "error", "failed"].includes(status));
}

function reasoningSummary(item: RecordValue): string | undefined {
  if (!Array.isArray(item.summary) || !item.summary.length || item.summary.length > 64) return undefined;
  const parts: string[] = [];
  for (const part of item.summary) {
    const value = record(part);
    if (value?.type !== "summary_text" || typeof value.text !== "string") return undefined;
    parts.push(value.text);
  }
  const text = parts.join("\n");
  return text.length <= 64 * 1024 ? text : undefined;
}

/** A fresh retry is safe only when the API explicitly rejects the stored
 * Responses continuation token. Textual error matching would retry genuine
 * model/tool failures after users have already seen streamed side effects. */
export function isHermesInvalidPreviousResponseIdError(payload: unknown): boolean {
  const value = record(payload);
  if (!value) return false;
  const response = record(value.response);
  const error = record(response?.error) ?? record(value.error) ?? value;
  const param = string(error.param);
  const code = string(error.code);
  return param === "previous_response_id" ||
    code === "invalid_previous_response_id" ||
    code === "previous_response_not_found";
}

/** Unknown named extension frames may lawfully carry non-JSON keepalive text. */
export function isHermesResponsesEventName(eventName: string): boolean {
  return new Set([
    "response.output_text.delta", "response.text.delta", "response.created", "response.in_progress",
    "response.function_call_arguments.delta", "response.function_call_arguments.done",
    "response.output_item.added", "response.output_item.done", "response.function_call_output",
    "response.completed", "response.failed", "response.incomplete", "hermes.tool.progress",
    "hermes.tool.completed", "error",
  ]).has(eventName);
}

/** Parse one complete SSE frame. Unknown/future frame types are safely ignored. */
export function parseHermesResponsesEvent(eventName: string, payload: unknown): HermesResponsesEvent {
  const value = record(payload);
  if (!value) return { kind: "ignore" };
  // `message` is SSE's default event type. Servers may send it explicitly
  // while carrying the actual Responses name in the JSON payload.
  const type = !eventName || eventName === "message" ? string(value.type) || "" : eventName;

  if (
    (type === "response.created" || type === "response.in_progress" ||
      type === "response.completed" || type === "response.failed" || type === "response.incomplete") &&
    hasUnsafeResponseId(value)
  ) {
    return { kind: "error", message: "Hermes API protocol error: invalid response id" };
  }

  if (type === "response.output_text.delta" || type === "response.text.delta") {
    const text = string(value.delta) ?? string(value.text);
    return text ? { kind: "text", text } : { kind: "ignore" };
  }

  if (type === "response.created" || type === "response.in_progress") {
    const id = responseId(value);
    return id ? { kind: "session", id } : { kind: "ignore" };
  }

  if (type === "response.output_item.added" || type === "response.output_item.done") {
    const item = record(value.item);
    if (item?.type === "reasoning") {
      const id = string(item.id);
      if (!id) return { kind: "ignore" };
      if (type === "response.output_item.added") return { kind: "reasoning", id, phase: "running" };
      if (item.status !== "completed") return { kind: "reasoning", id, phase: "unavailable" };
      const text = reasoningSummary(item);
      return { kind: "reasoning", id, phase: "complete", ...(text ? { text } : {}) };
    }
    // Message, reasoning, and future item ids must never settle tool calls.
    if (item?.type !== "function_call" && item?.type !== "function_call_output") return { kind: "ignore" };
    const id = toolId(value);
    if (!id) return { kind: "ignore" };
    if (item.type === "function_call") {
      // Completion here describes a model output item, not execution.
      const name = toolName(value);
      return name ? { kind: "tool_start", id, name, input: toolInput(value),
        ...(toolItemId(value) ? { itemId: toolItemId(value) } : {}) } : { kind: "ignore" };
    }
    if (type === "response.output_item.added" && item.status !== "completed") return { kind: "ignore" };
    return knownToolOutcome(value, item)
      ? toolEnd(id, value, item)
      : { kind: "ignore" };
  }

  // A function-call item is the canonical Responses announcement. Hermes can
  // also emit its progress extension before the item is finalised; both map to
  // the same native call id and ToolCallTracker deduplicates them.
  if (type === "response.function_call_arguments.delta") {
    const delta = string(value.delta);
    const id = string(value.call_id);
    const itemId = toolItemId(value);
    return delta
      ? {
          kind: "tool_input",
          ...(id ? { id } : {}),
          ...(itemId ? { itemId } : {}),
          input: delta,
          isFinal: false,
        }
      : { kind: "ignore" };
  }

  if (type === "response.function_call_arguments.done") {
    const input = string(value.arguments) ?? string(value.delta);
    const id = string(value.call_id);
    const itemId = toolItemId(value);
    return input && completeJson(input)
      ? {
          kind: "tool_input",
          ...(id ? { id } : {}),
          ...(itemId ? { itemId } : {}),
          input,
          isFinal: true,
        }
      : { kind: "ignore" };
  }

  if (type === "hermes.tool.progress") {
    const id = toolId(value);
    const name = toolName(value);
    const status = string(value.status);
    if (value.status !== undefined && !status) return { kind: "ignore" };
    if (id && (status === "completed" || status === "complete" || status === "error" || status === "failed")) {
      if (!knownToolOutcome(value, record(value.item))) return { kind: "ignore" };
      return toolEnd(id, value, record(value.item));
    }
    if (status !== undefined && !["running", "in_progress", "pending", "queued"].includes(status)) return { kind: "ignore" };
    return id && name
      ? { kind: "tool_start", id, name, input: toolInput(value), ...(toolItemId(value) ? { itemId: toolItemId(value) } : {}), ...(type === "hermes.tool.progress" && (status === "running" || status === "in_progress") ? { executionObserved: true as const } : {}) }
      : { kind: "ignore" };
  }

  if (
    type === "response.function_call_output" ||
    type === "hermes.tool.completed"
  ) {
    const id = toolId(value);
    if (!id) return { kind: "ignore" };
    const item = record(value.item);
    if (!knownToolOutcome(value, item)) return { kind: "ignore" };
    return toolEnd(id, value, item);
  }

  if (type === "response.completed") {
    const id = responseId(value);
    // `response.model` echoes the request, including ignored aliases. Only
    // the documented terminal runtime report identifies the served model
    // after fallback. Producers that omit it cannot confirm model identity.
    const model = cleanModelId(record(record(value.response)?.runtime)?.model);
    return { kind: "done", isError: false, ...(id ? { id } : {}), ...(model ? { model } : {}) };
  }
  if (type === "response.failed" || type === "response.incomplete") {
    const response = record(value.response);
    const error = record(response?.error) ?? record(value.error);
    const message = string(error?.message) ?? string(value.message);
    const id = responseId(value);
    return {
      kind: "done",
      isError: true,
      ...(id ? { id } : {}),
      ...(message ? { message } : {}),
      ...(isHermesInvalidPreviousResponseIdError(value) ? { invalidPreviousResponseId: true } : {}),
    };
  }
  if (type === "error") {
    const error = record(value.error);
    return {
      kind: "error",
      message: string(error?.message) ?? string(value.message) ?? "Hermes API failed",
      ...(isHermesInvalidPreviousResponseIdError(value) ? { invalidPreviousResponseId: true } : {}),
    };
  }
  return { kind: "ignore" };
}

/**
 * Incremental SSE decoder. Chunk boundaries are arbitrary and `data:` may be
 * split over lines, so callers must feed bytes rather than trying to split a
 * Fetch body on `\n\n` themselves.
 */
export class HermesSseDecoder {
  private buffer = "";
  private eventName = "";
  private data: string[] = [];

  private consumeLine(line: string, frames: Array<{ event: string; data: string }>) {
    if (!line) {
      if (this.data.length) {
        frames.push({ event: this.eventName, data: this.data.join("\n") });
      }
      this.eventName = "";
      this.data = [];
    } else {
      const colon = line.indexOf(":");
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
      if (field === "event") this.eventName = value;
      else if (field === "data") this.data.push(value);
    }
  }

  /** Drain complete lines. A trailing CR remains buffered until the next chunk
   * proves whether it begins CRLF; at end-of-stream a lone CR is final. */
  private drain(final: boolean): Array<{ event: string; data: string }> {
    const frames: Array<{ event: string; data: string }> = [];
    let cursor = 0;
    while (cursor < this.buffer.length) {
      const lf = this.buffer.indexOf("\n", cursor);
      const cr = this.buffer.indexOf("\r", cursor);
      const next = lf < 0 ? cr : cr < 0 ? lf : Math.min(lf, cr);
      if (next < 0) break;
      const terminator = this.buffer[next];
      // CR at a chunk edge might still pair with a following LF.
      if (terminator === "\r" && next === this.buffer.length - 1 && !final) break;
      const line = this.buffer.slice(cursor, next);
      cursor = next + 1;
      if (terminator === "\r" && this.buffer[cursor] === "\n") cursor += 1;
      this.consumeLine(line, frames);
    }
    this.buffer = this.buffer.slice(cursor);
    return frames;
  }

  push(chunk: string): Array<{ event: string; data: string }> {
    this.buffer += chunk;
    return this.drain(false);
  }

  finish(): Array<{ event: string; data: string }> {
    const frames = this.drain(true);
    // SSE servers normally terminate frames with a blank line. Treat a final
    // unterminated data line as a frame too, because proxies sometimes omit it.
    if (this.buffer) {
      this.consumeLine(this.buffer, frames);
      this.buffer = "";
    }
    if (this.data.length) {
      frames.push({ event: this.eventName, data: this.data.join("\n") });
      this.eventName = "";
      this.data = [];
    }
    return frames;
  }
}

export type HermesApiConfig = { baseUrl: string; apiKey: string };

/** Plain HTTP is only safe for a numeric loopback listener. Do not resolve
 * names here: a hostname such as `localhost` can be redirected by local DNS or
 * hosts-file policy, which would put prompts and bearer credentials on the
 * network. */
function isLiteralLoopbackHost(host: string): boolean {
  const normalized = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (normalized === "::1") return true;
  const octets = normalized.split(".");
  return octets.length === 4 &&
    octets[0] === "127" &&
    octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255);
}

/** Hermes's pre-stream 404 omits param/code but has this stable diagnostic.
 * Callers must additionally require HTTP 404 before treating it as resumable. */
export function isHermesMissingPreviousResponseError(payload: unknown): boolean {
  const value = record(payload);
  if (!value) return false;
  const response = record(value.response);
  const error = record(response?.error) ?? record(value.error) ?? value;
  return /^Previous response not found:\s*\S/i.test(string(error.message) ?? "");
}

/** Remote Hermes servers cannot read Cave's temporary image files. */
export function hermesApiCanAccessLocalFiles(config: HermesApiConfig): boolean {
  try {
    return isLiteralLoopbackHost(new URL(config.baseUrl).hostname);
  } catch {
    return false;
  }
}

/**
 * Opt in to the structured transport with a local/API-server endpoint. Remote
 * endpoints must use HTTPS; HTTP is limited to literal loopback listeners.
 * The key is read from the familiar-scoped spawn environment by the caller,
 * never from a request body or persisted transcript. Invalid values fall back
 * to the CLI, which remains functional but cannot promise tool bubbles.
 */
export function hermesApiConfig(
  env: Partial<Record<"HERMES_API_URL" | "HERMES_API_KEY", string | undefined>>,
): HermesApiConfig | null {
  const raw = env.HERMES_API_URL?.trim();
  const apiKey = env.HERMES_API_KEY?.trim();
  // Invalid configuration must select the unchanged CLI fallback rather than
  // letting fetch echo a malformed authorization value in an error message.
  if (!raw || !apiKey || /[\0-\x1F\x7F]/.test(apiKey)) return null;
  try {
    const url = new URL(raw);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.protocol === "http:" && !isLiteralLoopbackHost(url.hostname))
    ) return null;
    return {
      baseUrl: url.toString().replace(/\/$/, ""),
      apiKey,
    };
  } catch {
    return null;
  }
}

/** Accept either the server origin or an already-versioned `/v1` base URL. */
export function hermesResponsesUrl(config: HermesApiConfig): string {
  const baseUrl = config.baseUrl.replace(/\/v1\/responses$/, "");
  return `${baseUrl.endsWith("/v1") ? baseUrl : `${baseUrl}/v1`}/responses`;
}
