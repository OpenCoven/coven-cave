// The weave map — coven-threads memory made visible (cave-kgts).
//
// Pure builders for the surface's two readings of the same verified edges:
// a bipartite diagram (writers ⇄ protected surfaces, one edge per thread) and
// the List view that carries the identical rows as text.
//
// Fail-closed (Phase-4 §4): audit rows without a thread_id can't be attributed
// and are skipped, never guessed; unknown/stale tension renders as the blocked
// tone. Memory READS are not audited yet (Phase 5), so no "recalled" edge is
// drawn — none can be verified.
//
// The original force-directed graph builder (buildWeaveMap + its node/edge
// model) was retired in cave-3lklx: the redesign replaced the force layout,
// which left it with no caller outside its own test.

import type {
  AuditEntryView,
  ProposalView,
  TensionView,
  ThreadView,
} from "./threads-read.ts";

export type WeaveMapTone = "holds" | "frayed" | "snapped" | "blocked";

/** §2.1 tension → node tone; the two UI-only states fail closed to blocked. */
export function toneForTension(tension: TensionView): WeaveMapTone {
  switch (tension.state) {
    case "holds":
      return "holds";
    case "frayed":
      return "frayed";
    case "snapped":
      return "snapped";
    default:
      return "blocked";
  }
}

// ---------------------------------------------------------------------------
// Bipartite presentation (cave-f8rdi): writers on the left, protected surfaces
// on the right, one edge per thread. A force layout made every weave look like
// a different shape; two fixed lanes make "who may write where" readable at a
// glance and comparable between familiars. Paired with a text List view
// that carries the identical rows for anyone the diagram does not serve.

export type WeaveMapLink = {
  threadId: string;
  writer: string;
  surface: string;
  /** Index into `writers`; the left lane is deduplicated by writer identity. */
  writerIndex: number;
  /** Index into `surfaces`; one row per thread, worst-first from the caller. */
  surfaceIndex: number;
  tone: WeaveMapTone;
  strandCount: number;
  /** A staged write is waiting on a decision — drawn dashed, not solid. */
  pending: boolean;
};

export type BipartiteWeaveMap = {
  writers: string[];
  surfaces: { surface: string; tone: WeaveMapTone }[];
  links: WeaveMapLink[];
};

function pendingThreadIds(proposals: ProposalView[]): Set<string> {
  const ids = new Set<string>();
  for (const proposal of proposals) {
    if (proposal.parse !== "ok" || !proposal.payload) continue;
    ids.add(proposal.payload.threadId);
  }
  return ids;
}

export function buildBipartiteWeaveMap(args: {
  threads: ThreadView[];
  proposals: ProposalView[];
}): BipartiteWeaveMap {
  const staged = pendingThreadIds(args.proposals);
  const writers = [...new Set(args.threads.map((t) => t.writer))];
  // Index once: an indexOf per thread would rescan the writer lane on every
  // link, making the whole build quadratic in thread count.
  const writerIndex = new Map(writers.map((writer, index) => [writer, index]));
  const surfaces = args.threads.map((t) => ({ surface: t.surface, tone: toneForTension(t.tension) }));
  const links = args.threads.map((thread, index) => ({
    threadId: thread.id,
    writer: thread.writer,
    surface: thread.surface,
    writerIndex: writerIndex.get(thread.writer) ?? 0,
    surfaceIndex: index,
    tone: toneForTension(thread.tension),
    strandCount: thread.strandCount,
    pending: staged.has(thread.id),
  }));
  return { writers, surfaces, links };
}

export type WeaveMapRow = {
  threadId: string;
  tone: WeaveMapTone;
  label: string;
  /** What backs this edge, in the order the operator cares about. */
  evidence: string;
};

/** The List view of the map — the same edges as text, never a reduced set. */
export function weaveMapRows(args: {
  threads: ThreadView[];
  audit: AuditEntryView[];
  proposals: ProposalView[];
}): WeaveMapRow[] {
  const staged = pendingThreadIds(args.proposals);
  const auditedThreads = new Set(
    args.audit.map((entry) => entry.threadId).filter((id): id is string => id !== null),
  );
  return args.threads.map((thread) => {
    const parts = [`${thread.strandCount} strand${thread.strandCount === 1 ? "" : "s"}`, "authority"];
    if (auditedThreads.has(thread.id)) parts.push("audited");
    if (staged.has(thread.id)) parts.push("1 staged proposal");
    return {
      threadId: thread.id,
      tone: toneForTension(thread.tension),
      label: `${thread.surface} → ${thread.writer}`,
      evidence: parts.join(" · "),
    };
  });
}

// ---------------------------------------------------------------------------
// Geometry (#6747). The map is drawn at the container's own width so labels
// stay on the type scale instead of shrinking with a scaled viewBox. Each lane
// is sized to its labels, capped so the edges always keep room between them,
// and a label that still doesn't fit loses its middle, not its ends — a path's
// folder and file name are the parts that identify it.

/** Average advance of the map's mono label face at --text-xs. */
export const MAP_CHAR_PX = 7.2;
const MAP_PAD = 12;
const WRITER_GAP = 12;
const SURFACE_GAP = 14;
const MIN_EDGE_SPAN = 72;
/** Lane headers are uppercase eyebrows with tracking: wider per character. */
export const MAP_HEADER_CHAR_PX = 8.4;
export const WRITER_LANE = "WRITERS";
const SURFACE_LANE = "PROTECTED SURFACES";
const SURFACE_LANE_SHORT = "SURFACES";

export function middleEllipsis(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 1) return "…";
  const keep = max - 1;
  // Keep more of the end: a file name identifies a surface better than its folder.
  const head = Math.max(Math.floor(keep / 3), 1);
  const tail = keep - head;
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}

export type WeaveMapLayout = {
  width: number;
  height: number;
  laneLeft: number;
  laneRight: number;
  /** Baseline of the lane headers, above the first row. */
  headerY: number;
  rowHeight: number;
  writerY: number[];
  surfaceY: number[];
  writerLabelChars: number;
  surfaceLabelChars: number;
  /** The surface lane's header, shortened when the column is too narrow. */
  surfaceLane: string;
};

export function weaveMapLayout(input: {
  width: number;
  writers: string[];
  surfaces: string[];
}): WeaveMapLayout {
  const width = Math.max(Math.round(input.width), 280);
  const longest = (labels: string[]) => labels.reduce((max, label) => Math.max(max, label.length), 1);
  const writerChars = Math.min(longest(input.writers), Math.floor((width * 0.26) / MAP_CHAR_PX));
  // The writer column also holds its header, which ends at the lane.
  const laneLeft = MAP_PAD + Math.max(writerChars * MAP_CHAR_PX + WRITER_GAP, WRITER_LANE.length * MAP_HEADER_CHAR_PX);
  const roomRight = width - laneLeft - MIN_EDGE_SPAN - SURFACE_GAP - MAP_PAD;
  const surfaceChars = Math.max(
    Math.min(longest(input.surfaces), Math.floor(roomRight / MAP_CHAR_PX), Math.floor((width * 0.55) / MAP_CHAR_PX)),
    4,
  );
  // The surface column is as wide as its widest label or its header; a column
  // too narrow for the full header takes the short one rather than clipping.
  const labelsPx = surfaceChars * MAP_CHAR_PX;
  const headerPx = (label: string) => label.length * MAP_HEADER_CHAR_PX;
  const surfaceLane =
    headerPx(SURFACE_LANE) <= Math.max(labelsPx, roomRight) ? SURFACE_LANE : SURFACE_LANE_SHORT;
  const columnPx = Math.min(Math.max(labelsPx, headerPx(surfaceLane)), Math.max(roomRight, labelsPx));
  const laneRight = width - MAP_PAD - columnPx - SURFACE_GAP;
  const headerY = 16;
  const rowHeight = 30;
  const top = 36;
  const rows = Math.max(input.surfaces.length, 1);
  const surfaceY = input.surfaces.map((_, i) => top + rowHeight * i + rowHeight / 2);
  const first = top + rowHeight / 2;
  const last = top + rowHeight * (rows - 1) + rowHeight / 2;
  const writerY = input.writers.map((_, i, all) =>
    all.length <= 1 ? (first + last) / 2 : first + (i * (last - first)) / (all.length - 1),
  );
  return {
    width,
    height: top + rowHeight * rows + 10,
    laneLeft,
    laneRight,
    headerY,
    rowHeight,
    writerY,
    surfaceY,
    writerLabelChars: writerChars,
    surfaceLabelChars: surfaceChars,
    surfaceLane,
  };
}
