// Turns a tool call's saved text into typed blocks the chat card can draw
// (#7260). Cave picks each block from the shape of the data: a tool can't
// choose its own card, so it can't imitate a status or an approval.
//
// Pure. Nothing is dropped silently: extra wrapper fields become facts, hidden
// provider data sets `withheld`, and the card's Raw view keeps the saved text.

import { stripAnsi } from "./ansi.ts";
import { isToolActive, type ToolStatus } from "./chat-tool-state.ts";
import { isRenderableImageSrc, type ImageBlockDescriptor } from "./image-blocks.ts";
import { heldBackReason, type HeldBackReason } from "./tool-held-back.ts";
import { orderedToolEntries, prettyToolOutput, toolFieldLabel, toolValueKind } from "./tool-readable.ts";
import type { ToolCategory } from "./tool-visual.ts";

export type ToolValue =
  | { kind: "text" | "command" | "number" | "path" | "url"; text: string }
  | { kind: "code"; text: string; lang?: string }
  | { kind: "flag"; on: boolean }
  | { kind: "tags"; items: string[] }
  | { kind: "fields"; facts: ToolFact[] }
  | { kind: "table"; table: ToolTable };

export type ToolFact = { key: string; label: string; value: ToolValue };

/** Records that share fields. `more` counts the fields left to Raw. */
export type ToolTable = { columns: { key: string; label: string }[]; rows: (ToolValue | null)[][]; more: number };

/** A file or page a result points at. One with neither path nor url only names itself. */
export type ToolFile = { name: string; path?: string; url?: string; detail?: string };

export type ToolResultBlock =
  | { kind: "message"; text: string }
  /** Cave's own words about the result, never the tool's. */
  | { kind: "note"; text: string }
  /** The line that says why a longer log failed. */
  | { kind: "error"; text: string }
  | { kind: "code"; text: string; lang?: string; focusLine?: number }
  | { kind: "fields"; facts: ToolFact[] }
  | { kind: "table"; table: ToolTable }
  /** `output` is null when the blocks after it show what the command printed. */
  | { kind: "terminal"; command: string; exitCode: number | null; output: string | null; focusLine?: number }
  | { kind: "images"; images: ImageBlockDescriptor[] }
  | { kind: "files"; files: ToolFile[] };

export type ToolResultView = {
  blocks: ToolResultBlock[];
  /** The result without its wrapper, for Copy. */
  text: string;
  /** Cave's server hid provider data in this result. */
  withheld: boolean;
  /** The saved text stops before the result did. */
  cut: boolean;
  /** Cave saved a note in place of the result. */
  heldBack: HeldBackReason | null;
  /** The blocks read differently from the saved text, so Raw is worth offering. */
  reshaped: boolean;
};

type Call = { category: ToolCategory; status: ToolStatus; /** What a shell call ran, for its terminal block. */ command?: string };
type Rec = Record<string, unknown>;

/** What the server writes in place of provider state (chat-display-projection.ts). */
const WITHHELD = "[withheld provider state]";
const PREVIEW_CHARS = 140;
const PREVIEW_MAX_OUTPUT = 8_000;
const PROSE_CHARS = 1_200;
const PROSE_LINES = 12;
const MAX_DEPTH = 2;
const MAX_COLUMNS = 6;
const CELL_CHARS = 200;
/** A log this short is read at a glance, so its error needs no pointing out. */
const SHORT_LOG_LINES = 3;
/** What the server adds when it cuts a long result (chat-tool-events.ts). */
const CUT_SUFFIX = "[tool payload truncated]";
/** The columns worth keeping when records have more than fit. */
const COLUMN_ORDER = ["number", "name", "title", "id", "path", "status", "state", "type", "url", "html_url", "description", "date", "updated_at", "created_at"];
/** How runtimes report a command's exit code, as a line of its own. */
const EXIT_LINE = /^(?:<shellId: [^>\n]+ completed with exit code (-?\d+)>|<exited with exit code (-?\d+)>|\[exited with code (-?\d+)\])$/i;
const PLAIN_EXIT_LINE = /^exit code:? (-?\d+)$/i;
/** Lines that say what went wrong, the most telling kind first. */
const ERROR_LINES = [
  /^\s*(?:\S+?:\d+(?::\d+)?:?\s+)?(?:fatal|error|panic)(?:\[\w+\])?\s*:\s*\S/i,
  /\berror TS\d+:/,
  /^\s*(?:Uncaught )?[\w$.]*(?:Error|Exception)(?: \[\w+\])?: \S/,
  /^\s*thread '.*' .*panicked at/,
  /: (?:command not found|No such file or directory|Permission denied)\s*$/i,
  /^\s*(?:✖|✗|×|FAIL(?:ED)?\b)[\s:]+\S/,
  /^npm (?:ERR!|error)\s+\S/,
];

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
  if (Array.isArray(value) && depth < MAX_DEPTH) {
    if (value.length === 1 && isRecord(value[0])) return toolValue(key, value[0], depth);
    const table = toolTable(value);
    if (table) return { kind: "table", table };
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

/** Two or more records as rows, or null when the list holds anything else. */
function toolTable(list: unknown[]): ToolTable | null {
  if (list.length < 2 || !list.every(isRecord)) return null;
  const cell = (record: Rec, key: string): ToolValue | null => {
    const value = record[key];
    return isBlank(value) || value === WITHHELD || (Array.isArray(value) && !value.length) ? null : toolValue(key, value, MAX_DEPTH);
  };
  const keys = [...new Set(list.flatMap((record) => orderedToolEntries(record).map(([key]) => key)))]
    .filter((key) => list.some((record) => cell(record, key)));
  const fits = (value: ToolValue | null) => !value || value.kind === "flag" || value.kind === "tags" || ("text" in value && value.kind !== "code" && value.text.length <= CELL_CHARS);
  const plain = keys.filter((key) => list.every((record) => fits(cell(record, key))));
  if (!plain.length) return null;
  const rank = (key: string) => { const at = COLUMN_ORDER.indexOf(key); return at < 0 ? COLUMN_ORDER.length : at; };
  const kept = new Set(plain.length > MAX_COLUMNS ? [...plain].sort((a, b) => rank(a) - rank(b)).slice(0, MAX_COLUMNS) : plain);
  // Web addresses are long and name nothing, so they go last.
  const isLink = (key: string) => list.some((record) => cell(record, key)?.kind === "url");
  const columns = plain.filter((key) => kept.has(key)).sort((a, b) => Number(isLink(a)) - Number(isLink(b)));
  return {
    columns: columns.map((key) => ({ key, label: toolFieldLabel(key) })),
    rows: list.map((record) => columns.map((key) => cell(record, key))),
    more: keys.length - columns.length,
  };
}

/** A call's arguments as facts, or null when they have no names to label. */
export function toolRequestFacts(input: string | null | undefined): { facts: ToolFact[]; withheld: boolean } | null {
  const parsed = parseJson(input ?? "");
  if (!isRecord(parsed)) return null;
  const facts = toolFacts(parsed);
  return facts.length ? { facts, withheld: hidesProviderState(parsed) } : null;
}

/** The command a shell call ran, from its arguments. */
export function toolCommand(input: string | null | undefined): string {
  if (heldBackReason(input)) return "";
  const parsed = parseJson(input ?? "");
  if (parsed === undefined) return (input ?? "").trim();
  const command = isRecord(parsed) ? parsed.command ?? parsed.cmd : undefined;
  return typeof command === "string" ? command.trim() : "";
}

/** An image a tool sent, only as inline picture data Cave can show safely. */
function inlineImage(item: Rec): ImageBlockDescriptor | null {
  const source = isRecord(item.source) ? item.source : item;
  const type = source.mimeType ?? source.media_type;
  if (typeof type !== "string" || typeof source.data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(source.data)) return null;
  const src = `data:${type};base64,${source.data}`;
  return isRenderableImageSrc(src) ? { src, alt: "Image the tool returned" } : null;
}

function linkedFile(item: Rec): ToolFile | null {
  if (typeof item.uri !== "string" || !item.uri.trim()) return null;
  const uri = item.uri.trim();
  const label = [item.title, item.name].find((value) => typeof value === "string" && value.trim() !== "") as string | undefined;
  const detail = typeof item.description === "string" && item.description.trim() ? item.description.trim() : undefined;
  if (isWebAddress(uri)) return { name: label ?? uri, url: uri, detail };
  let path: string | undefined;
  if (/^file:\/\/\//i.test(uri)) try { path = decodeURIComponent(uri.slice(7)); } catch { /* shown by its name */ }
  return { name: label ?? path ?? uri, path, detail };
}

type Part = { text: string } | { image: ImageBlockDescriptor | null } | { file: ToolFile };

function contentPart(item: unknown): Part | null {
  if (!isRecord(item)) return null;
  if (item.type === "text" && typeof item.text === "string") return { text: item.text.trim() };
  if (item.type === "image") return { image: inlineImage(item) };
  if (item.type === "resource_link") { const file = linkedFile(item); return file && { file }; }
  if (item.type === "resource" && isRecord(item.resource)) {
    if (typeof item.resource.text === "string") return { text: item.resource.text.trim() };
    const file = linkedFile(item.resource);
    return file && { file };
  }
  return null;
}

/** What a connected tool wrapped (`{ content: [{ type: "text", text }] }`), and
 *  whatever else came with it. Null when it holds a kind Cave doesn't know. */
function unwrap(value: unknown, status: ToolStatus): { text: string; parts: Part[]; rest: Rec } | null {
  const items = Array.isArray(value) ? value : isRecord(value) ? value.content : undefined;
  if (!Array.isArray(items) || (Array.isArray(value) && !items.length)) return null;
  const parts = items.map(contentPart);
  if (!parts.every((part) => part !== null)) return null;
  // The row's status already says this. A failure it doesn't say stays in view.
  const { content: _content, isError, ...rest } = isRecord(value) ? value : {} as Rec;
  if (isError && status === "ok") rest.isError = isError;
  return { text: parts.map((part) => ("text" in part ? part.text : "")).filter(Boolean).join("\n\n"), parts, rest };
}

/** Takes the runtime's own exit line off a command's output. The last line
 *  wins, so a command can't hide its real code by printing one first. */
function splitExitCode(text: string, status: ToolStatus): { output: string; exitCode: number | null } {
  const lines = text.split("\n");
  const filled = lines.flatMap((line, index) => (line.trim() ? [index] : []));
  for (const at of new Set([filled.at(-1), filled[0]])) {
    if (at === undefined) continue;
    const line = lines[at]!.trim();
    const match = EXIT_LINE.exec(line) ?? (status === "error" ? PLAIN_EXIT_LINE.exec(line) : null);
    if (!match) continue;
    lines.splice(at, 1);
    return { output: lines.join("\n").replace(/^\s*\n|\s+$/g, ""), exitCode: Number(match.slice(1).find((code) => code !== undefined)) };
  }
  return { output: text, exitCode: null };
}

/** Where a log says what went wrong, counted from 1. */
function errorLine(lines: string[]): number | null {
  for (const pattern of ERROR_LINES) {
    const at = lines.findIndex((line) => pattern.test(line));
    if (at >= 0) return at + 1;
  }
  return null;
}

/** A longer failed log's own reason, and where to open the log. */
function failure(text: string, failed: boolean): { lead: ToolResultBlock[]; focusLine?: number } {
  const lines = text.split("\n");
  const at = failed && lines.length > SHORT_LOG_LINES ? errorLine(lines) : null;
  return at === null ? { lead: [] } : { lead: [{ kind: "error", text: lines[at - 1]!.trim() }], focusLine: at };
}

/** A search whose every line is a file's full path. */
function pathList(text: string): ToolFile[] | null {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  return lines.length && lines.every((line) => /^\/[^:\0]+$/.test(line)) ? lines.map((path) => ({ name: path, path })) : null;
}

/** JSON as fields or a table, when it holds something to name. */
function dataBlocks(text: string): ToolResultBlock[] | null {
  const parsed = parseJson(text);
  if (parsed === undefined) return null;
  const value = Array.isArray(parsed) && parsed.length === 1 ? parsed[0] : parsed;
  if (isRecord(value)) {
    const facts = toolFacts(value);
    if (facts.length) return [{ kind: "fields", facts }];
  }
  const table = Array.isArray(value) ? toolTable(value) : null;
  return [table ? { kind: "table", table } : { kind: "code", text: prettyToolOutput(text), lang: "json" }];
}

function textBlocks(text: string, { category, status, command }: Call, wrapped: boolean): ToolResultBlock[] {
  if (!text.trim()) return [];
  const failed = status === "error";
  const oneLine = !text.trim().includes("\n");
  if (category === "shell" && !wrapped) {
    const { output, exitCode } = splitExitCode(stripAnsi(text), status);
    // A refused command never ran, and a lone line without an exit code is the runtime talking.
    if (exitCode !== null || (failed ? !oneLine : status === "ok" || status === "unknown" || isToolActive(status))) {
      const data = dataBlocks(output);
      const { lead, focusLine } = failure(output, failed || Boolean(exitCode));
      return [...lead, { kind: "terminal", command: command ?? "", exitCode, output: data ? null : output, focusLine }, ...(data ?? [])];
    }
  }
  const data = dataBlocks(text);
  if (data) return data;
  // Picture data Cave couldn't keep whole is no use as text.
  if (/image/i.test(text) && /[A-Za-z0-9+/]{1000,}/.test(text)) return [{ kind: "note", text: "The tool returned an image that is too large to keep in this chat." }];
  const files = category === "search" && !failed ? pathList(text) : null;
  if (files) return [{ kind: "files", files }];
  // Command and file output keeps its columns, except a one-line failure.
  const spaced = !wrapped && (category === "shell" || category === "read" || category === "search");
  const stopped = status !== "ok" && !isToolActive(status);
  if (stopped ? oneLine : !spaced && isProse(text)) return [{ kind: "message", text: text.trim() }];
  const { lead, focusLine } = failure(text, failed);
  return [...lead, { kind: "code", text, focusLine }];
}

/** Neighbouring texts, pictures and files each become one block. */
function partBlocks(parts: Part[], call: Call): ToolResultBlock[] {
  const blocks: ToolResultBlock[] = [];
  let texts: string[] = [];
  const flush = () => { blocks.push(...textBlocks(texts.filter(Boolean).join("\n\n"), call, true)); texts = []; };
  for (const part of parts) {
    if ("text" in part) { texts.push(part.text); continue; }
    flush();
    const last = blocks.at(-1);
    if ("file" in part) {
      if (last?.kind === "files") last.files.push(part.file); else blocks.push({ kind: "files", files: [part.file] });
    } else if (!part.image) blocks.push({ kind: "note", text: "The tool returned an image that Cave can’t show." });
    else if (last?.kind === "images") last.images.push(part.image);
    else blocks.push({ kind: "images", images: [part.image] });
  }
  flush();
  return blocks;
}

export function toolResultView(saved: string, call: Call): ToolResultView {
  const heldBack = heldBackReason(saved);
  if (heldBack) return { blocks: [], text: "", withheld: false, cut: false, heldBack, reshaped: false };
  const cut = saved.trimEnd().endsWith(CUT_SUFFIX);
  const output = cut ? saved.trimEnd().slice(0, -CUT_SUFFIX.length).trimEnd() : saved;
  const parsed = parseJson(output);
  const withheld = parsed !== undefined && hidesProviderState(parsed);
  const wrapper = unwrap(parsed, call.status);
  if (!wrapper) {
    const blocks = textBlocks(output, call, false);
    const [first] = blocks;
    const terminal = blocks.find((block) => block.kind === "terminal");
    return {
      blocks,
      text: terminal ? splitExitCode(stripAnsi(output), call.status).output : output,
      withheld, cut, heldBack,
      reshaped: parsed !== undefined || Boolean(terminal) || first?.kind === "note" || first?.kind === "files",
    };
  }
  const { text, parts, rest } = wrapper;
  // Many servers send the same data twice, as text and as an object.
  if (JSON.stringify(rest.structuredContent) === JSON.stringify(parseJson(text))) delete rest.structuredContent;
  const extra = toolFacts(rest);
  return {
    blocks: [...partBlocks(parts, call), ...(extra.length ? [{ kind: "fields" as const, facts: extra }] : [])],
    text: text || output,
    withheld, cut, heldBack,
    reshaped: true,
  };
}

/** One line for a closed row: a short reply, or why a call failed. */
export function toolResultPreview(output: string | undefined, call: Call): string {
  if (!output?.trim() || output.length > PREVIEW_MAX_OUTPUT || isToolActive(call.status)) return "";
  const { blocks, text, heldBack } = toolResultView(output, call);
  if (heldBack) return "Result not shown";
  const first = blocks[0];
  const terminal = blocks.find((block) => block.kind === "terminal");
  const unhappy = call.status !== "ok" || Boolean(terminal?.exitCode);
  let line = "";
  if (first?.kind === "message" || first?.kind === "error") line = first.text.split("\n")[0]!;
  else if (unhappy && (terminal ? terminal.output !== null : first?.kind === "code" && !first.lang)) {
    const lines = text.split("\n").map((entry) => entry.trim()).filter(Boolean);
    const at = errorLine(lines);
    line = at !== null ? lines[at - 1]! : call.status === "ok" ? "" : lines[0] ?? "";
  }
  // A command the runtime calls a success can still have exited with an error.
  if (!line && terminal?.exitCode) line = `Exit code ${terminal.exitCode}`;
  line = line.replace(/\s+/g, " ").trim();
  return line.length <= PREVIEW_CHARS ? line : `${line.slice(0, PREVIEW_CHARS - 1)}…`;
}
