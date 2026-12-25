import { describeToolCall, plainCommand } from "./tool-action.ts";
import { NO_RESULT_LABEL, toolStatusCounts, toolStatusLabel, type ToolStatus } from "./chat-tool-state.ts";
// Pure model for the chat run rail — the right-hand instrument column from
// `Coven Cave - Chat Session.html` (cave-w716g).
//
// SCOPE IS DELIBERATELY NARROWER THAN THE FRAME. The frame draws eight panels;
// this builds the four the data actually supports, measured across the whole
// conversation store (1890 conversations, 7755 turns) rather than inferred from
// the types:
//
//   built    TIMELINE, TOOL MIX, DOING NOW, and the done/failed counts
//            — tools[].durationMs is present on 15383/15383 sampled calls.
//   omitted  PLAN and a LEFT counter. The obvious source, ChatTurn.progress[],
//            has the right shape but carries only status "notice" in practice
//            (35/35 entries) — it is a compatibility-diagnostics channel, not
//            an ordered plan. Nothing declares a step total either, so "how
//            many remain" is unknowable mid-run.
//   omitted  CONTEXT WINDOW and COST. Cave's pipeline for both is complete and
//            proven, but only 3 of 7755 turns carry usage/costUsd because the
//            harness adapters do not emit it (cave-0osmn). Rendering them would
//            be two permanently-blank boxes.
//
// The omissions are the point: the same ledger that landed this frame's session
// list refused its per-row step counts because "inventing them would be a row
// that lies". A LEFT counter with no denominator is that row.
//
// Dependency-free apart from the sibling instruments module (itself importless),
// so the derivation is unit-testable under bare node and can never disagree with
// the transcript it annotates.

import {
  THREAD_TOOL_CATEGORIES,
  toolCategory,
  type InstrumentTurn,
  type ThreadToolCategory,
} from "./chat-thread-instruments.ts";

/** One tool call placed on the timeline, in transcript order. */
export type RunRailSegment = {
  id: string;
  category: ThreadToolCategory;
  /** Share of the run's total tool time, 0..1. Zero-duration calls still get a
   *  floor share so a fast call is visible rather than invisible. */
  ratio: number;
  durationMs: number;
  status: ToolStatus;
};

/** A legend row: one category that actually occurred. */
export type RunRailMixRow = {
  category: ThreadToolCategory;
  count: number;
  /** Share of total calls, 0..1 — drives the proportional bar. */
  ratio: number;
};

/** The live/last step. Heading mirrors the frame's own three states. */
export type RunRailNow = {
  /** The call's own identity: two calls in a row can carry the same command. */
  id: string;
  heading: "Doing now" | "Requested" | "Rejected" | "Cancelled" | typeof NO_RESULT_LABEL | "Stopped at" | "Last step";
  name: string;
  /** The command or argument line, when the call carried one. */
  command: string | null;
  /** What `command` holds: a shell line, or another tool's file or query. */
  kind: "command" | "step";
  durationMs?: number;
};

export type RunRailModel = {
  calls: number;
  done: number;
  failed: number;
  running: number;
  requested: number;
  rejected: number;
  cancelled: number;
  unknown: number;
  /** Total tool time across the run. */
  totalMs: number;
  segments: RunRailSegment[];
  mix: RunRailMixRow[];
  now: RunRailNow | null;
  /** Age of the conversation, or null when it cannot be computed. */
  openMs: number | null;
};

/** A zero-duration call would otherwise vanish; give it a hairline share so the
 *  timeline reports "this happened" rather than silently dropping it. */
const MIN_SEGMENT_RATIO = 0.01;

/** Commands arrive as raw tool input — often a JSON blob. Pull out the human
 *  line when it is one, and never render an object as "[object Object]". */
export function runRailCommand(input: string | undefined): string | null {
  const raw = (input ?? "").trim();
  if (!raw) return null;
  if (raw.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        // The keys a shell/read/edit call actually uses, in the order a reader
        // would want them. `path` last: a command beats a bare filename.
        for (const key of ["command", "cmd", "CommandLine", "script", "query", "pattern", "path", "file_path", "filePath", "target_file", "Path", "AbsolutePath", "TargetFile"]) {
          const value = record[key];
          if (typeof value === "string" && value.trim()) return plainCommand(value);
        }
      }
      return null;
    } catch {
      // Truncated/streaming JSON is common mid-call — fall through and show the
      // raw text rather than nothing.
    }
  }
  return raw;
}

function elapsedMs(createdAt: string | undefined, nowMs: number): number | null {
  if (!createdAt) return null;
  const started = Date.parse(createdAt);
  if (!Number.isFinite(started)) return null;
  const delta = nowMs - started;
  return delta >= 0 ? delta : null;
}

/**
 * Derive the rail from the turns the transcript already renders.
 *
 * `nowMs` and `conversationCreatedAt` are injected rather than read from the
 * clock so the model stays pure and its tests are not time-dependent.
 */
export function runRailModel(
  turns: readonly InstrumentTurn[],
  options: { nowMs: number; conversationCreatedAt?: string },
): RunRailModel {
  const segments: RunRailSegment[] = [];
  const counts = new Map<ThreadToolCategory, number>();
  let totalMs = 0;
  let liveCall: { id: string; name: string; input?: string; durationMs?: number } | null = null;
  let lastCall: { id: string; name: string; input?: string; durationMs?: number; status: ToolStatus } | null = null;

  for (const turn of turns) {
    for (const [toolIndex, tool] of (turn.tools ?? []).entries()) {
      const category = toolCategory(tool.name);
      const durationMs = Math.max(0, tool.durationMs ?? 0);
      totalMs += durationMs;
      counts.set(category, (counts.get(category) ?? 0) + 1);
      const id = JSON.stringify([turn.id, tool.id, toolIndex]);
      segments.push({
        id,
        category,
        ratio: 0,
        durationMs,
        status: tool.status,
      });
      if (toolStatusCounts([tool.status]).running) {
        // Last running call wins: the newest is the one in flight.
        liveCall = { id, name: tool.name, input: tool.input, durationMs: tool.durationMs };
      }
      lastCall = {
        id,
        name: tool.name,
        input: tool.input,
        durationMs: tool.durationMs,
        status: tool.status,
      };
    }
  }

  // Proportional widths, computed once the total is known.
  for (const segment of segments) {
    const share = totalMs > 0 ? segment.durationMs / totalMs : 1 / Math.max(1, segments.length);
    segment.ratio = Math.max(MIN_SEGMENT_RATIO, share);
  }

  const calls = segments.length;
  const { ok: done, error: failed, running, requested, rejected, cancelled, unknown } = toolStatusCounts(segments.map((segment) => segment.status));
  const mix: RunRailMixRow[] = THREAD_TOOL_CATEGORIES.filter((c) => (counts.get(c) ?? 0) > 0).map(
    (category) => {
      const count = counts.get(category) ?? 0;
      return { category, count, ratio: calls > 0 ? count / calls : 0 };
    },
  );

  // Heading follows the frame: a live call is "Doing now"; otherwise the last
  // call is either where the run stopped or simply the last thing it did.
  let now: RunRailNow | null = null;
  if (liveCall) {
    now = {
      id: liveCall.id,
      heading: "Doing now",
      name: describeToolCall(liveCall.name, liveCall.input).label,
      kind: toolCategory(liveCall.name) === "shell" ? "command" : "step",
      command: runRailCommand(liveCall.input),
      ...(liveCall.durationMs !== undefined ? { durationMs: liveCall.durationMs } : {}),
    };
  } else if (lastCall) {
    const last = toolStatusCounts([lastCall.status]);
    now = {
      id: lastCall.id,
      kind: toolCategory(lastCall.name) === "shell" ? "command" : "step",
      heading: last.error ? "Stopped at" : last.requested ? "Requested" : last.rejected ? "Rejected" : last.cancelled ? "Cancelled" : last.unknown ? NO_RESULT_LABEL : "Last step",
      name: describeToolCall(lastCall.name, lastCall.input).label,
      command: runRailCommand(lastCall.input),
      ...(lastCall.durationMs !== undefined ? { durationMs: lastCall.durationMs } : {}),
    };
  }

  return {
    calls,
    done,
    failed,
    running,
    requested,
    rejected,
    cancelled,
    unknown,
    totalMs,
    segments,
    mix,
    now,
    openMs: elapsedMs(options.conversationCreatedAt, options.nowMs),
  };
}

/** Compact duration for the rail's small mono readouts: 820ms, 3.4s, 4m 20s. */
export function runRailDuration(ms: number | null | undefined): string | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  // Round BEFORE the minute test, not after: 59.6s rounds to 60, and "60s" is
  // the same defect as the "1m 60s" the next branch guards against — a readout
  // showing a unit's worth of the unit below it.
  if (seconds < 60 && (seconds < 10 || Math.round(seconds) < 60)) {
    return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds - minutes * 60);
  if (rest === 60) return `${minutes + 1}m`;
  if (minutes < 60) return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes - hours * 60;
  return mins ? `${hours}h ${mins}m` : `${hours}h`;
}

/** Axis ticks for the timeline — the frame shows five, evenly spaced. */
export function runRailTicks(totalMs: number, count = 5): number[] {
  if (!Number.isFinite(totalMs) || totalMs <= 0 || count < 2) return [];
  return Array.from({ length: count }, (_, i) => Math.round((totalMs * i) / (count - 1)));
}

/** Axis label for a tick. The origin reads "0s": "0ms" names a unit the rest
 *  of the axis never uses (#6927 item 9). */
export function runRailTickLabel(ms: number): string | null {
  return ms === 0 ? "0s" : runRailDuration(ms);
}

/** Hover label for one timeline segment: its category (the legend's word),
 *  duration and outcome, so a segment is identifiable without counting bars (#6927 item 9). */
export function runRailSegmentLabel(segment: RunRailSegment): string {
  return `${segment.category} · ${runRailDuration(segment.durationMs) ?? "no measured time"} · ${toolStatusLabel(segment.status)}`;
}

/** Longest first line the rail prints before truncating. */
const COMMAND_PREVIEW_CHARS = 120;

/** The last step's command as one readable line. A heredoc or script would
 *  otherwise print a dozen mono lines in a 300px rail (#6927 item 10). The
 *  full text stays available behind Show full command and Copy. */
export function runRailCommandPreview(command: string): { preview: string; truncated: boolean } {
  const lines = command.split(/\r?\n/);
  const first = lines.findIndex((line) => line.trim());
  if (first === -1) return { preview: "", truncated: false };
  const line = lines[first].trim();
  const more = lines.slice(first + 1).some((rest) => rest.trim());
  if (line.length > COMMAND_PREVIEW_CHARS) {
    return { preview: `${line.slice(0, COMMAND_PREVIEW_CHARS)}…`, truncated: true };
  }
  return { preview: line, truncated: more };
}
