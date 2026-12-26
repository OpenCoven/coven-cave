// Split assistant text on fenced `coven:flow-ops` blocks (#6821).
//
// Streaming rules match the other familiar markers (spec-blocks.ts,
// proposal-review-blocks.ts):
// - a flow-ops fence inside another code fence stays literal example text;
// - an unclosed flow-ops fence at the tail is hidden until its closing
//   delimiter arrives, so half-written JSON never shows as prose and never
//   applies;
// - a complete block is returned raw; the (lazy) chat card parses it, so a
//   malformed block is shown with its error instead of silently dropped.
//
// This module deliberately imports nothing heavier than the fence name: it
// runs on every assistant turn, and the node catalog stays out of Chat.

import { FLOW_OPS_FENCE } from "./flow-ops-fence.ts";

export type FlowOpsPiece =
  | { kind: "text"; text: string }
  | { kind: "flow-ops"; raw: string; ordinal: number };

export type FlowOpsSlice = {
  pieces: FlowOpsPiece[];
  /** True when an unclosed flow-ops fence was hidden from the tail. */
  pending: boolean;
};

const FLOW_OPS_OPEN_RE = new RegExp(`^ {0,3}(\`{3,}|~{3,})[ \\t]*${FLOW_OPS_FENCE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[ \\t]*$`);
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_RE = /^ {0,3}(`+|~+)[ \t]*$/;

type SourceLine = { start: number; end: number; content: string };

function sourceLines(text: string): SourceLine[] {
  const lines: SourceLine[] = [];
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline + 1;
    const contentEnd = newline === -1 ? text.length : newline;
    const trimmedEnd = contentEnd > start && text[contentEnd - 1] === "\r" ? contentEnd - 1 : contentEnd;
    lines.push({ start, end, content: text.slice(start, trimmedEnd) });
    start = end;
  }
  return lines;
}

function findFenceClose(lines: SourceLine[], openingIndex: number, fence: string): number {
  for (let index = openingIndex + 1; index < lines.length; index += 1) {
    const closing = lines[index].content.match(FENCE_CLOSE_RE);
    if (closing && closing[1][0] === fence[0] && closing[1].length >= fence.length) return index;
  }
  return -1;
}

/** Cheap pre-check so ordinary turns skip the line scan. */
export function mayContainFlowOps(text: string): boolean {
  return text.includes(FLOW_OPS_FENCE);
}

export function sliceFlowOpsBlocks(text: string): FlowOpsSlice {
  if (!mayContainFlowOps(text)) return { pieces: [{ kind: "text", text }], pending: false };

  const lines = sourceLines(text);
  const pieces: FlowOpsPiece[] = [];
  let cursor = 0;
  let ordinal = 0;
  let pending = false;
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const opening = line.content.match(FLOW_OPS_OPEN_RE);
    if (opening) {
      const closeIndex = findFenceClose(lines, index, opening[1]);
      if (closeIndex === -1) {
        // Still streaming: keep the prose before it, hide the partial block.
        if (line.start > cursor) pieces.push({ kind: "text", text: text.slice(cursor, line.start) });
        cursor = text.length;
        pending = true;
        break;
      }
      if (line.start > cursor) pieces.push({ kind: "text", text: text.slice(cursor, line.start) });
      const close = lines[closeIndex];
      const raw = text.slice(line.end, close.start).replace(/\r?\n$/, "");
      pieces.push({ kind: "flow-ops", raw, ordinal });
      ordinal += 1;
      cursor = close.end;
      index = closeIndex + 1;
      continue;
    }

    const ordinaryFence = line.content.match(FENCE_OPEN_RE);
    if (!ordinaryFence) {
      index += 1;
      continue;
    }
    const closeIndex = findFenceClose(lines, index, ordinaryFence[1]);
    // An unclosed ordinary fence swallows the rest: nothing after it is a block.
    if (closeIndex === -1) break;
    index = closeIndex + 1;
  }

  if (cursor === 0 && !pending) return { pieces: [{ kind: "text", text }], pending: false };
  if (cursor < text.length) pieces.push({ kind: "text", text: text.slice(cursor) });
  return { pieces: pieces.filter((piece) => piece.kind !== "text" || piece.text.length > 0), pending };
}
