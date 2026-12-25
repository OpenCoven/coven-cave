import type { OpenCodeEnvelopePath, OpenCodeEventSchema } from "@/lib/opencode-compatibility";

export type OpenCodeRunEvent =
  | { kind: "ignore"; sessionId?: string }
  | { kind: "text"; sessionId?: string; text: string; diagnostic?: "unknown-event" }
  | { kind: "tool_start"; sessionId?: string; id: string; name: string; input: unknown; executionObserved?: false }
  | { kind: "tool_progress"; sessionId?: string; id: string; output: unknown }
  | { kind: "tool_end"; sessionId?: string; id: string; output: unknown; isError: boolean; outcome?: "rejected" | "cancelled" }
  | { kind: "tool"; sessionId?: string; id: string; name: string; input: unknown; output: unknown; isError: boolean; outcome?: "rejected" | "cancelled"; durationMs?: number }
  /** Terminal `step_finish` token usage and cost. Raw `tokens`/`cost` values
   *  are passed through; the chat route validates them with
   *  parseStreamJsonUsage / parseCostUsd. */
  | { kind: "usage"; sessionId?: string; usage: unknown; totalCostUsd?: unknown }
  | { kind: "error"; sessionId?: string; message: string }
  | { kind: "other"; sessionId?: string; diagnostic?: "unknown-event" | "malformed-event" };

export type OpenCodeJsonLineHandlers = {
  onSession?: (sessionId: string) => void;
  onText?: (event: Extract<OpenCodeRunEvent, { kind: "text" }>) => void;
  onTool?: (event: Extract<OpenCodeRunEvent, { kind: "tool" }>) => void;
  onToolStart?: (event: Extract<OpenCodeRunEvent, { kind: "tool_start" }>) => void;
  onToolProgress?: (event: Extract<OpenCodeRunEvent, { kind: "tool_progress" }>) => void;
  onToolEnd?: (event: Extract<OpenCodeRunEvent, { kind: "tool_end" }>) => void;
  onUsage?: (event: Extract<OpenCodeRunEvent, { kind: "usage" }>) => void;
  onError?: (event: Extract<OpenCodeRunEvent, { kind: "error" }>) => void;
  onOther?: (event: Extract<OpenCodeRunEvent, { kind: "other" }>, rawEvent: unknown) => void;
  onMalformedJson?: () => void;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function stringAt(recordValue: Record<string, unknown> | null, ...keys: string[]): string | undefined {
  for (const key of keys) if (typeof recordValue?.[key] === "string") return recordValue[key] as string;
  return undefined;
}

type ShapeAlias = Exclude<keyof NonNullable<OpenCodeEventSchema["shape"]>, "envelope" | "textEnvelope" | "toolEnvelope" | "idEnvelope" | "payloadKind" | "discriminator">;

function shapeAliases(schema: OpenCodeEventSchema | undefined, key: ShapeAlias, defaults: string[]): string[] {
  const aliases = schema?.shape?.[key];
  return aliases?.length ? aliases : defaults;
}

function valueAt(recordValue: Record<string, unknown> | null, keys: string[]): unknown {
  for (const key of keys) if (recordValue && Object.hasOwn(recordValue, key)) return recordValue[key];
  return undefined;
}

function envelope(
  event: Record<string, unknown>,
  envelopes: OpenCodeEnvelopePath[],
): Record<string, unknown> | null {
  for (const path of envelopes) {
    if (path === "root") return event;
    const fields = typeof path === "string" ? [path] : path;
    let candidate: Record<string, unknown> | null = event;
    for (const field of fields) candidate = record(candidate?.[field]);
    if (candidate) return candidate;
  }
  return null;
}

function textEnvelope(event: Record<string, unknown>, schema: OpenCodeEventSchema | undefined): Record<string, unknown> | null {
  // Root is deliberately excluded by default. A signed profile must opt in
  // with `textEnvelope: ["root"]` before provider-controlled root fields can
  // become assistant text; generic envelopes may still use root for tools.
  const envelopes = schema?.shape?.textEnvelope
    ?? schema?.shape?.envelope.filter((field) => field !== "root")
    ?? ["part", "data"];
  return envelope(event, envelopes);
}

function eventTypes(schema: OpenCodeEventSchema | undefined, kind: keyof OpenCodeEventSchema["eventTypes"], defaults: string[]): string[] {
  // Selected signed schemas are authoritative. Empty optional mappings are
  // intentional (for example, a split-lifecycle protocol has no combined
  // tool-complete frame), so falling back here could revive a label that a
  // registry deliberately retired. Defaults are only for legacy callers with
  // no schema.
  return schema?.eventTypes[kind] ?? defaults;
}

function hasExpectedPayloadKind(
  payload: Record<string, unknown> | null,
  schema: OpenCodeEventSchema | undefined,
  expected: "text" | "tool",
): boolean {
  // No schema means the legacy helper is used by a caller that has not opted
  // into structured compatibility. Every selected profile must declare a
  // payload discriminator, so a familiar root event label alone can never
  // promote an evolved tool/unknown payload into rendered chat content.
  if (!schema) return true;
  const payloadKind = schema.shape.payloadKind;
  return payloadKind[expected].includes(stringAt(payload, payloadKind.field) ?? "");
}

function toolId(event: Record<string, unknown>, part: Record<string, unknown> | null, schema?: OpenCodeEventSchema): string | null {
  const aliases = shapeAliases(schema, "id", ["id", "callID", "callId", "toolCallId", "tool_call_id"]);
  // A signed protocol may keep payload fields nested while placing its stable
  // call ID on the root transport envelope. `idEnvelope` makes that choice
  // explicit; legacy profiles retain their observed payload-then-root order.
  const idSource = schema?.shape?.idEnvelope
    ? envelope(event, schema.shape.idEnvelope)
    : part;
  return stringAt(idSource, ...aliases) ?? (!schema?.shape?.idEnvelope ? stringAt(event, ...aliases) : undefined) ?? null;
}

function toolStatusValue(state: Record<string, unknown> | null, part: Record<string, unknown> | null, schema?: OpenCodeEventSchema): unknown {
  const aliases = shapeAliases(schema, "status", ["status"]);
  const value = valueAt(state, aliases);
  return value !== undefined ? value : valueAt(part, aliases);
}

function toolStatus(state: Record<string, unknown> | null, part: Record<string, unknown> | null, schema?: OpenCodeEventSchema): string | undefined {
  const value = toolStatusValue(state, part, schema);
  return typeof value === "string" ? value : undefined;
}

function terminalToolState(state: Record<string, unknown> | null, part: Record<string, unknown> | null, schema?: OpenCodeEventSchema): boolean {
  const status = toolStatus(state, part, schema)?.toLowerCase();
  return (schema?.shape?.terminalStates ?? ["completed", "complete", "error", "failed", "cancelled", "canceled", "aborted", "interrupted", "timeout", "timed_out"])
    .some((terminal) => terminal.toLowerCase() === status);
}

function toolStateIsError(state: Record<string, unknown> | null, part: Record<string, unknown> | null, schema?: OpenCodeEventSchema): boolean {
  const status = toolStatus(state, part, schema)?.toLowerCase();
  const errorStates = schema?.shape?.errorStates ?? ["error", "failed", "cancelled", "canceled", "aborted", "interrupted", "timeout", "timed_out"];
  const stateError = valueAt(state, shapeAliases(schema, "error", ["error"]));
  const partError = valueAt(part, shapeAliases(schema, "error", ["error"]));
  return errorStates.some((error) => error.toLowerCase() === status)
    || hasToolErrorPayload(stateError)
    || hasToolErrorPayload(partError);
}

// OpenCode reports a refused or stopped call as an error whose message is one
// of its own fixed sentences (core/src/v1/permission.ts and
// session/processor.ts in v1.18.3). Neither is a tool that failed (#7104).
const OPENCODE_REFUSED_CALL = /^The user (?:rejected permission to use|has specified a rule which prevents you from using) this specific tool call\b/;
const OPENCODE_CANCELLED_STATES = new Set(["cancelled", "canceled", "aborted", "interrupted"]);

function toolStateOutcome(state: Record<string, unknown> | null, part: Record<string, unknown> | null, schema?: OpenCodeEventSchema): { outcome?: "rejected" | "cancelled" } {
  const status = toolStatus(state, part, schema)?.toLowerCase();
  if (status && OPENCODE_CANCELLED_STATES.has(status)) return { outcome: "cancelled" };
  const errorAliases = shapeAliases(schema, "error", ["error"]);
  const error = valueAt(state, errorAliases) ?? valueAt(part, errorAliases);
  if (typeof error !== "string") return {};
  if (OPENCODE_REFUSED_CALL.test(error)) return { outcome: "rejected" };
  return error === "Tool execution aborted" ? { outcome: "cancelled" } : {};
}

/** Boolean `error: false` is a conventional successful-result marker, not a
 * payload to render or a reason to settle a tool bubble as failed. */
function hasToolErrorPayload(value: unknown): boolean {
  return value !== undefined
    && value !== null
    && value !== false
    && (typeof value !== "string" || value.trim().length > 0);
}

/** OpenCode reports a call once it is over, with its own start and end times. */
function toolStateDuration(state: Record<string, unknown> | null | undefined): { durationMs?: number } {
  const time = state?.time as { start?: unknown; end?: unknown } | undefined;
  if (typeof time?.start !== "number" || typeof time.end !== "number") return {};
  const durationMs = time.end - time.start;
  return Number.isFinite(durationMs) && durationMs >= 0 ? { durationMs } : {};
}

/** Decode OpenCode's `run --format json` envelope without trusting its fields. */
export function parseOpenCodeRunEvent(value: unknown, schema?: OpenCodeEventSchema): OpenCodeRunEvent {
  const event = record(value);
  if (!event) {
    return { kind: "other", diagnostic: "malformed-event" };
  }
  const part = envelope(event, schema?.shape?.envelope ?? ["part", "data", "root"]);
  const sessionAliases = shapeAliases(schema, "sessionId", ["sessionID", "sessionId", "session_id"]);
  // Protocol revisions may keep the native session on the declared payload.
  // Prefer that envelope, then preserve the legacy root-level fallback.
  const sessionId = stringAt(part, ...sessionAliases) ?? stringAt(event, ...sessionAliases);
  const discriminator = schema?.shape?.discriminator ?? { envelope: "root" as const, field: "type" };
  const eventType = stringAt(envelope(event, [discriminator.envelope]), discriminator.field);
  if (!eventType) return { kind: "other", sessionId, diagnostic: "malformed-event" };
  // OpenCode's terminal `step_finish` event carries token usage and cost on
  // its payload (`part.tokens` / `part.cost`; observed CLI 1.18.x). Extract
  // them through the same envelope used for text/tools so the chat route can
  // validate them with parseStreamJsonUsage / parseCostUsd. A `step_finish`
  // with no usage falls through to the ordinary lifecycle handling below.
  if (eventType === "step_finish") {
    const usageSource = part ?? event;
    const tokens = valueAt(usageSource, ["tokens"]);
    const cost = valueAt(usageSource, ["cost"]);
    if (tokens !== undefined || cost !== undefined) {
      return { kind: "usage", sessionId, usage: tokens, totalCostUsd: cost };
    }
  }
  if (eventTypes(schema, "ignored", ["step_start", "step_finish"]).includes(eventType)) {
    // Lifecycle/control frames are deliberately non-renderable. The selected
    // schema nevertheless authorizes their label, so retain its session token:
    // OpenCode emits it on step_start before terminal text/tool frames. If a
    // future client reuses a lifecycle label for an otherwise schema-authorized
    // text payload, preserve that assistant text but quarantine the profile;
    // silently dropping it would corrupt the transcript during a protocol
    // transition.
    const lifecyclePayload = record(part);
    const carriesText = valueAt(lifecyclePayload, shapeAliases(schema, "text", ["text", "content"])) !== undefined;
    const lifecycleTextEnvelope = textEnvelope(event, schema);
    const lifecycleText = stringAt(lifecycleTextEnvelope, ...shapeAliases(schema, "text", ["text", "content"]));
    if (lifecycleText !== undefined && hasExpectedPayloadKind(lifecycleTextEnvelope, schema, "text")) {
      return { kind: "text", sessionId, text: lifecycleText, diagnostic: "unknown-event" };
    }
    // Lifecycle labels are schema-authorized only for metadata. If a future
    // client reuses one for a tool payload, ignoring it would silently drop
    // activity without quarantining this now-stale profile.
    if (lifecyclePayload && hasExpectedPayloadKind(lifecyclePayload, schema, "tool")) {
      return { kind: "other", sessionId, diagnostic: "unknown-event" };
    }
    return sessionId && !carriesText ? { kind: "ignore", sessionId } : { kind: "ignore" };
  }
  if (eventTypes(schema, "error", ["error"]).includes(eventType)) {
    const errorValue = valueAt(part, shapeAliases(schema, "error", ["error"])) ?? event.error;
    const error = record(errorValue);
    const errorData = record(error?.data);
    const message =
      typeof error?.message === "string"
        ? error.message
        : typeof errorData?.message === "string"
          ? errorData.message
          : typeof errorValue === "string"
            ? errorValue
            : "OpenCode failed";
    return { kind: "error", sessionId, message };
  }
  // OpenCode has emitted both a nested `part` envelope and a root-level
  // `{ type: "tool", callID, state }` envelope. The selected schema decides
  // which event labels are trusted; this only reads either observed shape.
  const textAliases = shapeAliases(schema, "text", ["text", "content"]);
  const text = stringAt(textEnvelope(event, schema), ...textAliases);
  const trustedText = text !== undefined && hasExpectedPayloadKind(textEnvelope(event, schema), schema, "text");
  if (eventTypes(schema, "text", ["text"]).includes(eventType) && trustedText) {
    return { kind: "text", sessionId, text };
  }
  // Tool payloads are stricter than errors/session metadata: v1 only trusts
  // the documented nested `part` envelope, while a separately negotiated
  // legacy/future schema may explicitly select another bounded location.
  const toolPart = envelope(event, schema?.shape?.toolEnvelope ?? schema?.shape?.envelope ?? ["part", "data", "root"]);
  const stateAliases = shapeAliases(schema, "state", ["state"]);
  const state = record(valueAt(toolPart, stateAliases)) ?? record(valueAt(event, stateAliases));
  const id = toolId(event, toolPart, schema);
  const toolStartTypes = eventTypes(schema, "toolStart", ["tool_start"]);
  const toolProgressTypes = eventTypes(schema, "toolProgress", []);
  const toolEndTypes = eventTypes(schema, "toolEnd", ["tool_result"]);
  const toolCompleteTypes = eventTypes(schema, "toolComplete", ["tool_use"]);
  const isToolEvent = [...toolStartTypes, ...toolProgressTypes, ...toolEndTypes, ...toolCompleteTypes].includes(eventType);
  const rawStatus = toolStatusValue(state, toolPart, schema);
  const status = typeof rawStatus === "string" ? rawStatus.toLowerCase() : undefined;
  const terminal = terminalToolState(state, toolPart, schema);
  if (isToolEvent && id && toolPart && hasExpectedPayloadKind(toolPart, schema, "tool")) {
    if (rawStatus !== undefined && typeof rawStatus !== "string") {
      return { kind: "other", sessionId, diagnostic: "malformed-event" };
    }
    if (status !== undefined && !terminal && !["pending", "queued", "running", "in_progress"].includes(status)) {
      return { kind: "other", sessionId, diagnostic: "unknown-event" };
    }
  }
  if (toolStartTypes.includes(eventType) && id && toolPart && hasExpectedPayloadKind(toolPart, schema, "tool") && !terminalToolState(state, toolPart, schema)) {
    return { kind: "tool_start", ...(["pending", "queued"].includes(toolStatus(state, toolPart, schema)?.toLowerCase() ?? "") ? { executionObserved: false as const } : {}), sessionId, id, name: stringAt(toolPart, ...shapeAliases(schema, "name", ["tool", "name"])) ?? "tool", input: valueAt(state, shapeAliases(schema, "input", ["input"])) ?? valueAt(toolPart, shapeAliases(schema, "input", ["input"])) ?? {} };
  }
  if (toolProgressTypes.includes(eventType) && id && toolPart && hasExpectedPayloadKind(toolPart, schema, "tool") && !terminalToolState(state, toolPart, schema)) {
    const output = shapeAliases(schema, "output", ["output"]);
    return { kind: "tool_progress", sessionId, id, output: valueAt(state, output) ?? valueAt(toolPart, output) ?? "" };
  }
  if (toolEndTypes.includes(eventType) && id && toolPart && hasExpectedPayloadKind(toolPart, schema, "tool")) {
    if (status !== undefined && !terminal) return { kind: "other", sessionId, diagnostic: "malformed-event" };
    const output = shapeAliases(schema, "output", ["output"]);
    const error = shapeAliases(schema, "error", ["error"]);
    return { kind: "tool_end", sessionId, id, output: valueAt(state, output) ?? valueAt(state, error) ?? valueAt(toolPart, output) ?? valueAt(toolPart, error) ?? "", isError: toolStateIsError(state, toolPart, schema), ...toolStateOutcome(state, toolPart, schema) };
  }
  if (toolCompleteTypes.includes(eventType) && id && toolPart && hasExpectedPayloadKind(toolPart, schema, "tool")) {
    // Legacy `tool_use` frames can omit status; their output/error signals
    // completion. An explicit nonterminal state takes precedence over a
    // preview payload and must never fabricate a successful/failed result.
    const output = shapeAliases(schema, "output", ["output"]);
    const error = shapeAliases(schema, "error", ["error"]);
    const stateError = valueAt(state, error);
    const partError = valueAt(toolPart, error);
    const hasTerminalPayload = valueAt(state, output) !== undefined
      || hasToolErrorPayload(stateError)
      || valueAt(toolPart, output) !== undefined
      || hasToolErrorPayload(partError);
    if (!terminal && (status !== undefined || !hasTerminalPayload)) {
      return { kind: "tool_start", ...(toolStatus(state, toolPart, schema)?.toLowerCase() !== "running" ? { executionObserved: false as const } : {}), sessionId, id, name: stringAt(toolPart, ...shapeAliases(schema, "name", ["tool", "name"])) ?? "tool", input: valueAt(state, shapeAliases(schema, "input", ["input"])) ?? valueAt(toolPart, shapeAliases(schema, "input", ["input"])) ?? {} };
    }
    return {
      kind: "tool",
      sessionId,
      id,
      name: stringAt(toolPart, ...shapeAliases(schema, "name", ["tool", "name"])) ?? "tool",
      input: valueAt(state, shapeAliases(schema, "input", ["input"])) ?? valueAt(toolPart, shapeAliases(schema, "input", ["input"])) ?? {},
      output: valueAt(state, output) ?? valueAt(state, error) ?? valueAt(toolPart, output) ?? valueAt(toolPart, error) ?? "",
      isError: toolStateIsError(state, toolPart, schema),
      ...toolStateDuration(state),
      ...toolStateOutcome(state, toolPart, schema),
    };
  }
  const knownType = [
    ...eventTypes(schema, "text", ["text"]),
    ...toolStartTypes,
    ...toolProgressTypes,
    ...toolEndTypes,
    ...toolCompleteTypes,
    ...eventTypes(schema, "error", ["error"]),
  ].includes(eventType);
  // An evolved event label cannot authorize arbitrary provider payloads, but
  // a text envelope and payload kind already authorized by the signed schema
  // remain safe assistant content. Preserve that reply while the handler also
  // emits one redacted compatibility warning and quarantines future turns.
  if (!knownType && schema && trustedText) {
    return { kind: "text", sessionId, text, diagnostic: "unknown-event" };
  }
  return {
    kind: "other",
    sessionId,
    diagnostic: knownType ? "malformed-event" : "unknown-event",
  };
}

/**
 * Parse and dispatch one JSONL frame using a selected compatibility schema.
 * Keeping this boundary independent of the HTTP route makes the same
 * session/payload safety contract executable in focused tests.
 */
export function handleOpenCodeJsonLine(
  line: string,
  schema: OpenCodeEventSchema | undefined,
  handlers: OpenCodeJsonLineHandlers,
): void {
  try {
    const rawEvent = JSON.parse(line) as unknown;
    const event = parseOpenCodeRunEvent(rawEvent, schema);
    // `other` includes unknown event labels and malformed selected envelopes.
    // An unknown label can still return safe signed-envelope text for the
    // current transcript, but its session-shaped field remains untrusted: it
    // must not poison the native resume token for a later turn.
    // Error payloads are provider-controlled and an error frame is never a
    // successful native-session handshake. Keeping its session-looking field
    // would let a schema-compatible but evolved error envelope overwrite the
    // next turn's resume target. Lifecycle/text/tool frames remain the only
    // trusted sources of a native session token.
    const trustedSession = event.kind !== "other"
      && event.kind !== "error"
      && !(event.kind === "text" && event.diagnostic === "unknown-event");
    if (trustedSession && event.sessionId) handlers.onSession?.(event.sessionId);
    switch (event.kind) {
      case "ignore": return;
      case "text":
        handlers.onText?.(event);
        if (event.diagnostic) handlers.onOther?.({ kind: "other", sessionId: event.sessionId, diagnostic: event.diagnostic }, rawEvent);
        return;
      case "tool": handlers.onTool?.(event); return;
      case "tool_start": handlers.onToolStart?.(event); return;
      case "tool_progress": handlers.onToolProgress?.(event); return;
      case "tool_end": handlers.onToolEnd?.(event); return;
      case "usage": handlers.onUsage?.(event); return;
      case "error": handlers.onError?.(event); return;
      case "other": handlers.onOther?.(event, rawEvent); return;
    }
  } catch {
    handlers.onMalformedJson?.();
  }
}
