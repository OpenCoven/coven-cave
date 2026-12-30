// Antigravity CLI (`agy`) direct chat integration (#6852).
//
// Cave launches `agy` itself for familiar chat, one process per turn, with
// `--output-format stream-json`. The protocol, failures and permission
// behaviour below come from the scrubbed 1.5.27 captures in
// src/lib/fixtures/agy (README there), not from AGY's documentation, which
// disagrees with the binary in several places. Val's design decisions are on
// #6850.
//
// AGY output is untrusted data: tool parameters, outputs and error strings can
// repeat prompts, paths, file contents or credentials. Nothing here copies an
// error string into user-visible copy; failures map to fixed categories.

import type { TurnUsage } from "./usage-format.ts";

/** The oldest AGY that has every flag and event this integration relies on:
 * `--settings` (1.5.8), the unknown-conversation error (1.5.20) and
 * `agy usage` (1.5.22). */
export const AGY_MIN_VERSION = "1.5.22";

/** The efforts `agy --effort` accepts (1.5.27 help). */
export const AGY_EFFORTS = ["none", "low", "medium", "high", "xhigh", "max"] as const;
export type AgyEffort = (typeof AGY_EFFORTS)[number];

/**
 * Read only: deny every file write and every shell command for this session
 * only (`--settings` is never saved). Verified in the deny-rule captures: both
 * end as a TOOL_ERROR. A deny rule does not appear in `denied_actions`.
 */
export const AGY_READ_ONLY_SETTINGS = JSON.stringify({
  permissions: { deny: ["write_file(*)", "command(*)"] },
});

const CONVERSATION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** AGY conversation ids are UUIDs. Anything else is never passed to argv. */
export function isAgyConversationId(value: unknown): value is string {
  return typeof value === "string" && CONVERSATION_ID_RE.test(value);
}

export function isAgyEffort(value: unknown): value is AgyEffort {
  return typeof value === "string" && (AGY_EFFORTS as readonly string[]).includes(value);
}

/** AGY has no system-prompt flag, so the familiar's identity rides the prompt,
 * the same way Cave's direct Copilot path does. */
export function agyIdentityPreamble(
  familiarId: string,
  displayName?: string,
  role?: string,
): string {
  const name =
    displayName?.trim() ||
    (familiarId ? familiarId.charAt(0).toUpperCase() + familiarId.slice(1) : "");
  if (!name) return "";
  const cleanRole = role?.trim();
  return cleanRole
    ? `[Identity: You are ${name}, a ${cleanRole}. Respond as ${name}, not as the underlying Antigravity CLI.]`
    : `[Identity: You are ${name}. Respond as ${name}, not as the underlying Antigravity CLI.]`;
}

/** Cave's shared runtime-scope preamble says a familiar may run commands in
 * its granted roots. Scoped AGY refuses every shell command in Cave, so say so
 * rather than let the familiar spend its turn on refused commands. */
export function agyAccessNote(permissionMode: "full" | "read" | "unrestricted"): string {
  if (permissionMode === "unrestricted") return "[Access: shell enabled. Respect the assigned folders and private state instructions.]";
  return permissionMode === "read"
    ? "[Access: read only. File edits and shell commands are refused in this session; read and answer.]"
    : "[Access: you can read files and edit files in the folders Cave granted. Shell commands are refused in this session, so use file tools instead.]";
}

export type AgyChatArgsInput = {
  prompt: string;
  /** A native AGY conversation id to resume; null starts a new conversation. */
  resumeConversationId: string | null;
  /** A model family (`gemini-4-neon`), full id or label; null keeps AGY's default. */
  model: string | null;
  effort: string | null;
  permissionMode: "full" | "read" | "unrestricted";
  /** Writable project roots and the familiar workspace (never read-only roots). */
  writeGrantDirs: readonly string[];
};

/**
 * Build `agy` argv for one chat turn.
 *
 * - `--mode accept-edits` in both scoped modes: file edits stay inside the
 *   working directory and `--add-dir` roots, and AGY refuses every shell
 *   command. AGY has no mode that confines shell writes (`--sandbox` retries a
 *   refused command unsandboxed), so Full access in Cave means "edit files in
 *   granted folders, no shell" for AGY. The UI and docs name that limitation.
 * - Read only adds deny rules for every write and command.
 * - `--disable-slash-commands`: a chat message that starts with `/` is text,
 *   never an AGY command or skill.
 * - `-p=<prompt>` keeps a prompt that starts with `-` from reading as a flag.
 *   `-p` takes the next argument verbatim, so it must be the last flag.
 */
export function buildAgyChatArgs(input: AgyChatArgsInput): string[] {
  const args = ["--output-format", "stream-json", "--disable-slash-commands"];
  if (isAgyConversationId(input.resumeConversationId)) {
    args.push("--conversation", input.resumeConversationId);
  }
  const model = input.model?.trim();
  if (model) args.push("--model", model);
  if (model && isAgyEffort(input.effort)) args.push("--effort", input.effort);
  if (input.permissionMode === "unrestricted") args.push("--dangerously-skip-permissions");
  else args.push("--mode", "accept-edits");
  if (input.permissionMode === "read") args.push("--settings", AGY_READ_ONLY_SETTINGS);
  for (const directory of input.writeGrantDirs) {
    if (directory.trim()) args.push("--add-dir", directory);
  }
  args.push(`-p=${input.prompt}`);
  return args;
}

/** A model id with its effort suffix removed, when the suffix is a known effort.
 * `gemini-4-neon-low` becomes family `gemini-4-neon` and effort `low`. AGY
 * rejects a suffixed id with a different `--effort`, so Cave launches the
 * family and passes the effort separately. */
export function splitAgyModelEffort(modelId: string): { family: string; effort: AgyEffort | null } {
  const match = /^(.+)-(none|low|medium|high|xhigh|max)$/.exec(modelId.trim());
  if (!match) return { family: modelId.trim(), effort: null };
  return { family: match[1], effort: match[2] as AgyEffort };
}

// ---------------------------------------------------------------- stream

export type AgyDeniedAction = { action: string; displayName: string | null };

export type AgyFinishedReason = "interrupted" | "print_timeout" | "error";

/** Fixed failure categories. The error string itself is never surfaced. */
export type AgyFailureKind =
  | "signed_out"
  | "model_rejected"
  | "conversation_not_found"
  | "interrupted"
  | "timeout"
  | "other";

export type AgyStreamEvent =
  | { kind: "init"; conversationId: string | null; model: string | null }
  | { kind: "text"; text: string }
  | { kind: "tool_start"; id: string; name: string; input: Record<string, unknown> }
  | {
      kind: "tool_end";
      id: string;
      name: string;
      input: Record<string, unknown>;
      output: string | null;
      isError: boolean;
    }
  | { kind: "step_usage"; usage: TurnUsage; thinkingTokens: number }
  | {
      kind: "result";
      conversationId: string | null;
      ok: boolean;
      finishedReason: AgyFinishedReason | null;
      failure: AgyFailureKind | null;
      deniedActions: AgyDeniedAction[];
      /** Conversation-cumulative on a resumed turn; prefer summed step usage. */
      usage: TurnUsage | undefined;
    }
  | { kind: "ignore" }
  | { kind: "unknown"; fingerprint: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

/** AGY usage: `input_tokens` excludes cache reads (total = input + output). */
export function parseAgyUsage(raw: unknown): { usage: TurnUsage; thinkingTokens: number } | undefined {
  if (!isRecord(raw)) return undefined;
  const usage: TurnUsage = {
    inputTokens: count(raw.input_tokens),
    outputTokens: count(raw.output_tokens),
  };
  const cacheRead = count(raw.cache_read_tokens);
  if (cacheRead) usage.cacheReadTokens = cacheRead;
  return { usage, thinkingTokens: count(raw.thinking_tokens) };
}

export function addAgyUsage(a: TurnUsage | undefined, b: TurnUsage): TurnUsage {
  if (!a) return { ...b };
  const sum: TurnUsage = {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
  };
  const cache = (a.cacheReadTokens ?? 0) + (b.cacheReadTokens ?? 0);
  if (cache) sum.cacheReadTokens = cache;
  return sum;
}

/** Classify AGY's own error text into a fixed category. */
export function classifyAgyFailure(
  error: unknown,
  finishedReason: AgyFinishedReason | null,
): AgyFailureKind {
  if (finishedReason === "interrupted") return "interrupted";
  if (finishedReason === "print_timeout") return "timeout";
  const text = typeof error === "string" ? error.slice(0, 4096) : "";
  if (/\bauthentication (?:failed|required|timed out)\b|please sign in\b/i.test(text)) return "signed_out";
  if (/^invalid model selection\b|\bconflicts with\b.*\beffort\b|\bis not recognized as a known model\b/im.test(text)) return "model_rejected";
  if (/^conversation "[^"]*" not found$/m.test(text)) return "conversation_not_found";
  return "other";
}

/** Fixed, support-safe remediation for each failure. */
export function agyFailureMessage(kind: AgyFailureKind): string {
  switch (kind) {
    case "signed_out":
      return "Antigravity CLI is signed out. Run `agy` in a terminal to sign in, then retry.";
    case "model_rejected":
      return "Antigravity CLI rejected the selected model or effort. Choose another model, then retry.";
    case "conversation_not_found":
      return "Antigravity CLI no longer has this conversation. Cave started a new one with recent context.";
    case "interrupted":
      return "Stopped.";
    case "timeout":
      return "Antigravity CLI ran out of time before it finished this reply. Anything it wrote is kept above. Retry, or ask for a smaller step.";
    default:
      return "Antigravity CLI reported an error before finishing the turn. Check `agy` in a terminal, then retry.";
  }
}

function stringField(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function shapeFingerprint(raw: unknown): string {
  if (!isRecord(raw)) return Array.isArray(raw) ? "array" : typeof raw;
  const event = typeof raw.event === "string" ? raw.event.slice(0, 40) : "?";
  const inner = isRecord(raw[event]) ? Object.keys(raw[event] as object).sort().slice(0, 12).join(",") : "";
  return `${event}:${inner}`;
}

/** Map one parsed stream-json line to Cave events (usually one). An
 * agent_response DONE event can carry both a last text delta and usage. */
export function parseAgyStreamEvents(raw: unknown): AgyStreamEvent[] {
  if (!isRecord(raw) || typeof raw.event !== "string") {
    return [{ kind: "unknown", fingerprint: shapeFingerprint(raw) }];
  }
  if (raw.event === "init") {
    const init = isRecord(raw.init) ? raw.init : {};
    const id = stringField(raw.conversation_id);
    return [{
      kind: "init",
      conversationId: isAgyConversationId(id) ? id : null,
      model: stringField(init.model),
    }];
  }
  if (raw.event === "step_update") {
    const step = raw.step_update;
    if (!isRecord(step)) return [{ kind: "unknown", fingerprint: shapeFingerprint(raw) }];
    const state = step.state;
    const index = typeof step.step_index === "number" && Number.isInteger(step.step_index) ? step.step_index : null;
    if (step.step_type === "agent_response") {
      // Text streams while ACTIVE; the DONE event may carry a final delta and
      // always carries this step's usage.
      const events: AgyStreamEvent[] = [];
      if (typeof step.text_delta === "string" && step.text_delta) {
        events.push({ kind: "text", text: step.text_delta });
      }
      if (state === "DONE") {
        const parsed = parseAgyUsage(step.usage);
        if (parsed) events.push({ kind: "step_usage", ...parsed });
      }
      return events.length ? events : [{ kind: "ignore" }];
    }
    if (step.step_type === "tool") {
      if (index === null) return [{ kind: "unknown", fingerprint: shapeFingerprint(raw) }];
      const info = isRecord(step.tool_info) ? step.tool_info : {};
      const name = stringField(step.tool_name) ?? stringField(info.name) ?? "tool";
      const input = isRecord(info.parameters) ? info.parameters : {};
      const id = `agy-step-${index}`;
      if (state === "ACTIVE") return [{ kind: "tool_start", id, name, input }];
      if (state === "DONE" || state === "ERROR") {
        const error = isRecord(info.error) ? info.error : null;
        return [{
          kind: "tool_end",
          id,
          name,
          input,
          output: state === "ERROR"
            ? stringField(error?.message)
            : stringField(info.output),
          isError: state === "ERROR",
        }];
      }
      return [{ kind: "unknown", fingerprint: shapeFingerprint(raw) }];
    }
    // user_input, system_message, checkpoint and subagent_info steps carry no
    // assistant text or tool activity Cave renders.
    return [{ kind: "ignore" }];
  }
  if (raw.event === "result") {
    const result = raw.result;
    if (!isRecord(result)) return [{ kind: "unknown", fingerprint: shapeFingerprint(raw) }];
    const reason = result.finished_reason;
    const finishedReason: AgyFinishedReason | null =
      reason === "interrupted" || reason === "print_timeout" || reason === "error" ? reason : null;
    const ok = result.status === "SUCCESS";
    const denied = Array.isArray(result.denied_actions) ? result.denied_actions : [];
    const id = stringField(result.conversation_id);
    return [{
      kind: "result",
      conversationId: isAgyConversationId(id) ? id : null,
      ok,
      finishedReason,
      failure: ok ? null : classifyAgyFailure(result.error, finishedReason),
      deniedActions: denied.filter(isRecord).map((entry) => ({
        action: typeof entry.action === "string" ? entry.action.slice(0, 64) : "action",
        displayName: typeof entry.display_name === "string" ? entry.display_name.slice(0, 64) : null,
      })),
      usage: parseAgyUsage(result.usage)?.usage,
    }];
  }
  return [{ kind: "unknown", fingerprint: shapeFingerprint(raw) }];
}

/** The first event for a line; convenient where a line carries one event. */
export function parseAgyStreamEvent(raw: unknown): AgyStreamEvent {
  return parseAgyStreamEvents(raw)[0] ?? { kind: "ignore" };
}

/** What a refused AGY call tried, for Cave's refusal classifier (#7104).
 * Every captured refusal, a headless denial or a deny rule, ends the tool in
 * ERROR with "permission check failed". The path is passed on only for Cave
 * to find the registered project; it is never shown (#6356). */
export function agyRefusedCall(
  name: string,
  input: Record<string, unknown>,
  output: string | null | undefined,
): { operation: "change" | "command" | "read" | "web" | "tool"; path?: string } | null {
  if (!output || !/^permission check failed\b/.test(output)) return null;
  const operation = agyActionOperation(name);
  const target = [input.Path, input.AbsolutePath, input.TargetFile, input.DirectoryPath, input.SearchPath]
    .find((value): value is string => typeof value === "string" && value.length > 0);
  // Only a file action has a folder Cave can place; a command line never travels.
  return target && (operation === "change" || operation === "read") ? { operation, path: target } : { operation };
}

/** The kind of action an AGY tool or `denied_actions` entry names. */
export function agyActionOperation(name: string): "change" | "command" | "read" | "web" | "tool" {
  const tool = name.toLowerCase();
  if (tool === "run_command" || tool === "command") return "command";
  if (/^(write|edit|replace|multi_replace|create|delete|move|rename)_/.test(tool) || tool.endsWith("_file_content")) return "change";
  // Web first: read_url_content reads a page, not a file.
  if (tool.startsWith("browser_") || tool.includes("url") || tool.includes("web")) return "web";
  if (/^(view|read|list|grep|find|search_in)_/.test(tool) || tool === "list_dir") return "read";
  return "tool";
}

/** Shown on a call AGY reported finished in a batch its refusal cut short. */
export const AGY_UNCONFIRMED_CALL_NOTE =
  "Antigravity CLI reported this call finished, but it ended the turn after refusing another action, so it may not have run.";

/** The reply Cave writes when a refusal ended AGY's turn with no text. It
 * stands on its own in a reloaded transcript, where the live card is gone. */
export function agyRefusalEndedTurnText(title: string): string {
  return `_${title}, so it stopped without a reply._`;
}

