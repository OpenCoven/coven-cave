"use client";

// The weave map (cave-kgts, redrawn for cave-f8rdi) — who may write where, and
// what backs each claim. Two fixed lanes, writers on the left and protected
// surfaces on the right, with one edge per thread:
//
//   weight  — strands behind the binding (a thicker line is better evidence,
//             not more traffic)
//   tone    — the thread's tension; unknown/stale wear blocked, fail-closed
//   dashed  — a staged write is waiting on your decision
//
// A force layout gave every weave a different silhouette, so no two weaves
// could be compared; fixed lanes make the shape mean something. The List
// toggle carries the identical rows as text — the diagram is never the only
// copy of the data, and memory READS still draw no edge because none can be
// verified yet (Phase 5).

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { SegmentedControl } from "@opencoven/ui/components/ui/segmented-control";
import {
  buildBipartiteWeaveMap,
  middleEllipsis,
  weaveMapLayout,
  weaveMapRows,
  WRITER_LANE,
  type WeaveMapTone,
} from "@/lib/weave-map";
import type { AuditEntryView, ProposalView, ThreadView } from "@/lib/threads-read";

const TONE_VAR: Record<WeaveMapTone, string> = {
  holds: "var(--color-success)",
  frayed: "var(--color-warning)",
  snapped: "var(--color-danger)",
  blocked: "var(--border-strong)",
};

const LEGEND: { tone: WeaveMapTone; label: string }[] = [
  { tone: "holds", label: "Holds" },
  { tone: "frayed", label: "Frayed" },
  { tone: "snapped", label: "Snapped" },
  { tone: "blocked", label: "Can't verify" },
];

/** Width before the first measurement; the server and first paint use it. */
const INITIAL_WIDTH = 720;

function activateOnKey(event: KeyboardEvent, run: () => void) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    run();
  }
}

export function WeaveMapCanvas({
  threads,
  audit,
  proposals,
  asList,
  onPresentation,
  blockedReason,
  highlightThreadId,
  onHighlightThread,
  onOpenThread,
}: {
  threads: ThreadView[];
  audit: AuditEntryView[];
  proposals: ProposalView[];
  asList: boolean;
  onPresentation: (asList: boolean) => void;
  /** Set when the weave's threads could not be enumerated at all. */
  blockedReason: string | null;
  /** The thread hovered or focused anywhere on the surface; others dim. */
  highlightThreadId: string | null;
  onHighlightThread: (threadId: string | null) => void;
  /** Opens the thread in the list below, where its evidence is. */
  onOpenThread: (threadId: string) => void;
}) {
  const map = buildBipartiteWeaveMap({ threads, proposals });
  const rows = weaveMapRows({ threads, audit, proposals });
  // Drawn at the container's own width so labels keep their type size; a
  // scaled viewBox shrank them on narrow panes and clipped long paths.
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(INITIAL_WIDTH);
  useEffect(() => {
    const node = frame.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [asList, blockedReason]);
  const layout = weaveMapLayout({
    width,
    writers: map.writers,
    surfaces: map.surfaces.map((entry) => entry.surface),
  });
  const dim = (threadId: string) => highlightThreadId !== null && highlightThreadId !== threadId;

  return (
    <section aria-label="Weave map">
      <div className="wv-section__head">
        <h3 className="wv-eyebrow">Map</h3>
        <SegmentedControl
          aria-label="Map presentation"
          density="compact"
          value={asList ? "list" : "map"}
          options={[{ value: "map", label: "Map" }, { value: "list", label: "List" }]}
          onValueChange={(mode) => onPresentation(mode === "list")}
        />
      </div>
      <div className="wv-card">
        {blockedReason !== null ? (
          <p role="status" className="wv-map__blocked">
            No map — {blockedReason}, so no edge can be drawn as evidence.
          </p>
        ) : asList ? (
          <ul className="wv-maplist">
            {rows.map((row) => (
              <li key={row.threadId} data-highlight={highlightThreadId === row.threadId ? "true" : undefined}>
                <button
                  type="button"
                  className="wv-maplist__row focus-ring-inset"
                  onClick={() => onOpenThread(row.threadId)}
                  onMouseEnter={() => onHighlightThread(row.threadId)}
                  onMouseLeave={() => onHighlightThread(null)}
                  onFocus={() => onHighlightThread(row.threadId)}
                  onBlur={() => onHighlightThread(null)}
                >
                  <span className="wv-maplist__dot" data-tone={row.tone} aria-hidden />
                  <span className="wv-maplist__label">{row.label}</span>
                  <span className="wv-maplist__edges">{row.evidence}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="wv-map" ref={frame}>
            <svg
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              width={layout.width}
              height={layout.height}
              role="group"
              aria-label={`Weave map: ${map.links.length} threads binding ${map.writers.length} writers to ${map.surfaces.length} protected surfaces. Each surface opens its thread. The List view carries the same rows as text.`}
            >
              <text
                x={layout.laneLeft}
                y={layout.headerY}
                textAnchor="end"
                className="wv-map__lane"
                fill="var(--text-muted)"
                aria-hidden
              >
                {WRITER_LANE}
              </text>
              <text
                x={layout.laneRight + 14}
                y={layout.headerY}
                className="wv-map__lane"
                fill="var(--text-muted)"
                aria-hidden
              >
                {layout.surfaceLane}
              </text>
              {map.writers.map((writer, index) => {
                const y = layout.writerY[index] ?? 0;
                return (
                  <g key={writer} aria-hidden>
                    <circle cx={layout.laneLeft} cy={y} r={5} fill="var(--accent-presence)" />
                    <text
                      x={layout.laneLeft - 12}
                      y={y + 4}
                      textAnchor="end"
                      className="wv-map__label"
                      fill="var(--text-secondary)"
                    >
                      <title>{writer}</title>
                      {middleEllipsis(writer, layout.writerLabelChars)}
                    </text>
                  </g>
                );
              })}
              {map.links.map((link) => {
                const y1 = layout.writerY[link.writerIndex] ?? 0;
                const y2 = layout.surfaceY[link.surfaceIndex] ?? 0;
                const tone = TONE_VAR[link.tone];
                const curve = Math.min(130, (layout.laneRight - layout.laneLeft) / 2.5);
                const d = `M${layout.laneLeft} ${y1} C${layout.laneLeft + curve} ${y1} ${layout.laneRight - curve} ${y2} ${layout.laneRight} ${y2}`;
                const label = middleEllipsis(link.surface, layout.surfaceLabelChars);
                const open = () => onOpenThread(link.threadId);
                return (
                  <g
                    key={link.threadId}
                    role="button"
                    tabIndex={0}
                    aria-label={`Open thread ${link.surface} written by ${link.writer}`}
                    className="wv-map__thread"
                    data-dim={dim(link.threadId) ? "true" : undefined}
                    onClick={open}
                    onKeyDown={(event) => activateOnKey(event, open)}
                    onMouseEnter={() => onHighlightThread(link.threadId)}
                    onMouseLeave={() => onHighlightThread(null)}
                    onFocus={() => onHighlightThread(link.threadId)}
                    onBlur={() => onHighlightThread(null)}
                  >
                    <title>{`${link.surface} ← ${link.writer}`}</title>
                    {/* Wide transparent stroke: the edge is a target, not a hairline. */}
                    <path d={d} fill="none" stroke="transparent" strokeWidth={12} />
                    <path
                      d={d}
                      fill="none"
                      stroke={tone}
                      strokeWidth={link.pending ? 1.4 : Math.min(1.2 + link.strandCount * 0.5, 3.2)}
                      strokeDasharray={link.pending ? "5 4" : undefined}
                      opacity={link.tone === "holds" ? 0.5 : 0.95}
                    />
                    <rect
                      className="wv-map__focus"
                      x={layout.laneRight - 10}
                      y={y2 - layout.rowHeight / 2 + 3}
                      width={layout.width - layout.laneRight - 2}
                      height={layout.rowHeight - 6}
                      rx={4}
                    />
                    <rect x={layout.laneRight - 4} y={y2 - 4} width={8} height={8} rx={1.5} fill={tone} />
                    <text x={layout.laneRight + 14} y={y2 + 4} className="wv-map__label" fill="var(--text-primary)">
                      {label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}
        <div className="wv-card__note">
          <ul className="wv-map__legend" aria-label="Map legend">
            {LEGEND.map((item) => (
              <li key={item.tone}>
                <span className="wv-maplist__dot" data-tone={item.tone} aria-hidden />
                {item.label}
              </li>
            ))}
            <li>
              <span className="wv-map__dash" aria-hidden />
              Staged write waiting on you
            </li>
          </ul>
          <p>
            A thicker line has more strands behind the binding. Memory reads
            aren&rsquo;t audited yet, so the map shows verified writes and contracts only.
          </p>
        </div>
      </div>
    </section>
  );
}
