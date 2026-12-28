// Turns a tool call's saved text into typed blocks the chat card can draw
// (#7260). Cave picks each block from the shape of the data: a tool can't
// choose its own card, so it can't imitate a status or an approval.
//
// Pure. Nothing is dropped silently: extra wrapper fields become facts, hidden
// provider data sets `withheld`, and the card's Raw view keeps the saved text.

import { isToolActive, type ToolStatus } from "./chat-tool-state.ts";
import { orderedToolEntries, prettyToolOutput, toolFieldLabel, toolValueKind } from "./tool-readable.ts";
import type { ToolCategory } from "./tool-visual.ts";

export type ToolValue =
  | { kind: "text" | "command" | "number" | "path" | "url"; text: string }
  | { kind: "code"; text: string; lang?: string }
  | { kind: "flag"; on: boolean }
  | { kind: "tags"; items: string[] }
  | { kind: "fields"; facts: ToolFact[] };

export type ToolFact = { key: string; label: string; value: ToolValue };

export type ToolResultBlock =
  | { kind: "message"; text: string }
  | { kind: "code"; text: string; lang?: string }
  | { kind: "fields"; facts: ToolFact[] };

export type ToolResultView = {
  blocks: ToolResultBlock[];
  /** The result without its wrapper, for Copy. */
  text: string;
  /** Cave's server hid provider data in this result. */
  withheld: boolean;
  /** The blocks read differently from the saved text, so Raw is worth offering. */
  reshaped: boolean;
};

type Call = { category: ToolCategory; status: ToolStatus };
type Rec = Record<string, unknown>;

/** What the server writes in place of provider state (chat-display-projection.ts). */
const WITHHELD = "[withheld provider state]";
const PREVIEW_CHARS = 140;
const PREVIEW_MAX_OUTPUT = 8_000;
const PROSE_CHARS = 1_200;
const PROSE_LINES = 12;
const MAX_DEPTH = 2;

const isRecord = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const isBlank = (value: unknown) => value === undefined || value === null || (typeof value === "string" && value.trim() === "");

function parseJson(raw: string): unknown {
  const text = raw.trim();
  if (!text.startsWith("{") && !text.startsWith("[")) return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}

function hidesProviderState(value: unknown): boolean {
  if (value === WITHHELD) return true;
  if (Array.isArray(value)) return value.some(hidesProviderState);
  return isRecord(value) && Object.values(value).some(hidesProviderState);
}

/** Words to read, as opposed to text whose spacing carries meaning. */
function isProse(text: string): boolean {
  const lines = text.split("\n");
  return text.length <= PROSE_CHARS && lines.length <= PROSE_LINES
    && !lines.some((line) => line.includes("\t") || /^\s{2,}\S/.test(line) || /^(\||```|@@|[+-]{3} )/.test(line));
}

function isWebAddress(text: string): boolean {
  if (!/^https?:\/\/\S+$/i.test(text)) return false;
  try { return Boolean(new URL(text).hostname); } catch { return false; }
}

function toolValue(key: string, value: unknown, depth: number): ToolValue {
  if (typeof value === "boolean") return { kind: "flag", on: value };
  if (typeof value === "number") return { kind: "number", text: String(value) };
  if (Array.isArray(value) && value.length > 0 && value.length <= 12 && value.every((item) => typeof item === "string" && item.trim() !== "" && item.length <= 40 && !item.includes("\n"))) {
    return { kind: "tags", items: value as string[] };
  }
  if (isRecord(value) && depth < MAX_DEPTH) {
    const facts = toolFacts(value, depth + 1);
    if (facts.length > 0 && facts.length <= 12) return { kind: "fields", facts };
  }
  if (typeof value !== "string") return { kind: "code", text: JSON.stringify(value, null, 2), lang: "json" };
  const text = value;
  const kind = toolValueKind(key, value);
  if (kind === "code") return { kind: "code", text };
  if (kind === "command") return text.includes("\n") ? { kind: "code", text, lang: "bash" } : { kind: "command", text };
  if (kind === "path" && !text.includes("\n")) return { kind: "path", text };
  if (isWebAddress(text.trim())) return { kind: "url", text: text.trim() };
  return isProse(text) ? { kind: "text", text: text.trim() } : { kind: "code", text };
}

function toolFacts(record: Rec, depth = 0): ToolFact[] {
  return orderedToolEntries(record)
    .filter(([, value]) => !isBlank(value) && value !== WITHHELD)
    .map(([key, value]) => ({ key, label: toolFieldLabel(key), value: toolValue(key, value, depth) }));
}

/** A call's arguments as facts, or null when they have no names to label. */
export function toolRequestFacts(input: string | null | undefined): { facts: ToolFact[]; withheld: boolean } | null {
  const parsed = parseJson(input ?? "");
  if (!isRecord(parsed)) return null;
  const facts = toolFacts(parsed);
  return facts.length ? { facts, withheld: hidesProviderState(parsed) } : null;
}

/** The text a connected tool wrapped (`{ content: [{ type: "text", text }] }`),
 *  and whatever else came with it. Null when it holds anything but text. */
function unwrap(value: unknown, status: ToolStatus): { text: string; rest: Rec } | null {
  const items = Array.isArray(value) ? value : isRecord(value) ? value.content : undefined;
  if (!Array.isArray(items) || (Array.isArray(value) && !items.length)) return null;
  if (!items.every((item) => isRecord(item) && item.type === "text" && typeof item.text === "string")) return null;
  // The row's status already says this. A failure it doesn't say stays in view.
  const { content: _content, isError, ...rest } = isRecord(value) ? value : {} as Rec;
  if (isError && status === "ok") rest.isError = isError;
  return { text: items.map((item: Rec) => (item.text as string).trim()).filter(Boolean).join("\n\n"), rest };
}

function textBlocks(text: string, { category, status }: Call, wrapped: boolean): ToolResultBlock[] {
  if (!text.trim()) return [];
  const parsed = parseJson(text);
  if (isRecord(parsed)) {
    const facts = toolFacts(parsed);
    if (facts.length) return [{ kind: "fields", facts }];
  }
  if (parsed !== undefined) return [{ kind: "code", text: prettyToolOutput(text), lang: "json" }];
  const failed = status !== "ok" && !isToolActive(status);
  // Command and file output keeps its columns, except a one-line failure.
  const spaced = !wrapped && (category === "shell" || category === "read" || category === "search");
  const message = failed && !text.trim().includes("\n") ? true : !failed && !spaced && isProse(text);
  return [message ? { kind: "message", text: text.trim() } : { kind: "code", text }];
}

export function toolResultView(output: string, call: Call): ToolResultView {
  const parsed = parseJson(output);
  const withheld = parsed !== undefined && hidesProviderState(parsed);
  const wrapper = unwrap(parsed, call.status);
  if (!wrapper) {
    const blocks = textBlocks(output, call, false);
    return { blocks, text: output, withheld, reshaped: parsed !== undefined };
  }
  const { text, rest } = wrapper;
  // Many servers send the same data twice, as text and as an object.
  if (JSON.stringify(rest.structuredContent) === JSON.stringify(parseJson(text))) delete rest.structuredContent;
  const extra = toolFacts(rest);
  return {
    blocks: [...textBlocks(text, call, true), ...(extra.length ? [{ kind: "fields" as const, facts: extra }] : [])],
    text: text || output,
    withheld,
    reshaped: true,
  };
}

/** One line for a closed row: a short reply, or why a call failed. */
export function toolResultPreview(output: string | undefined, call: Call): string {
  if (!output?.trim() || output.length > PREVIEW_MAX_OUTPUT || isToolActive(call.status)) return "";
  const { blocks: [first], text } = toolResultView(output, call);
  let line = "";
  if (first?.kind === "message") line = first.text.split("\n")[0]!;
  else if (call.status !== "ok" && first?.kind === "code" && !first.lang) {
    const lines = text.split("\n").map((entry) => entry.trim()).filter(Boolean);
    line = lines.find((entry) => !/^exit code:? \d+$/i.test(entry)) ?? lines[0] ?? "";
  }
  line = line.replace(/\s+/g, " ").trim();
  return line.length <= PREVIEW_CHARS ? line : `${line.slice(0, PREVIEW_CHARS - 1)}…`;
}
