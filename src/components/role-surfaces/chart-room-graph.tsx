"use client";

/**
 * chart-room-graph — the Graph lens.
 *
 * Columns represent dependency depth in the visible graph.
 *
 * Selecting a linked task traces its chain. An isolated task opens its inspector.
 */

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { type CSSProperties, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useEffectEvent, useRef } from "react";
import { Icon } from "@/lib/icon";
import { ChartDot } from "./chart-room-parts";
import { graphStatusLabel, type ChartStep, type GraphLayout } from "./chart-room-model";

export function ChartNodeFace({ title, status, state, children }: {
  title: string; status: string; state: string; children?: React.ReactNode;
}) {
  return <>
    <span className="cr-node__title">{title}</span>
    <span className="cr-node__top">
      <span className="cr-state" data-state={state}>{status}</span>
      {children}
    </span>
  </>;
}

export type RouteVisibility = "dim" | "hide" | "show";

export function ChartRoomGraph({
  steps,
  scopedIds,
  layout,
  selectedId,
  chain,
  routeVisibility,
  zoom,
  pan,
  panning,
  nodeHeight,
  ownerName,
  projectColor,
  projectName,
  onTrace,
  onPanStart,
  onZoomIn,
  onZoomOut,
  onFit,
  fittedFrame,
  onReset,
}: {
  steps: readonly ChartStep[];
  scopedIds: ReadonlySet<string>;
  layout: GraphLayout;
  selectedId: string | null;
  chain: ReadonlySet<string>;
  routeVisibility: RouteVisibility;
  zoom: number;
  pan: { x: number; y: number };
  panning: boolean;
  nodeHeight: number;
  ownerName: (id: string | null) => string;
  projectColor: (id: string | null) => string | null;
  projectName: (id: string | null) => string;
  onTrace: (id: string) => void;
  onPanStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset: () => void;
  fittedFrame?: { width: number; height: number };
  onFit: (zoom: number, pan: { x: number; y: number }, frame: { width: number; height: number }) => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const selectedNode = useRef<HTMLButtonElement>(null);

  function fit(selection: boolean, maximumZoom = 1.6, minimumZoom = 0) {
    const frame = viewport.current;
    if (!frame) return;
    const node = selection ? selectedNode.current : null;
    const width = node?.offsetWidth ?? layout.width;
    const height = node?.offsetHeight ?? layout.height;
    const availableWidth = frame.clientWidth - 32;
    const availableHeight = frame.clientHeight - 64;
    if (availableWidth <= 0 || availableHeight <= 0) return;
    const scale = Math.max(minimumZoom, Math.min(maximumZoom, availableWidth / width, availableHeight / height));
    onFit(scale, {
      x: 16 + Math.max(0, (availableWidth - width * scale) / 2) - (node?.offsetLeft ?? 0) * scale,
      y: 16 + (minimumZoom > 0 ? 0 : (availableHeight - height * scale) / 2) - (node?.offsetTop ?? 0) * scale,
    }, { width: frame.clientWidth, height: frame.clientHeight });
  }

  const fitViewport = useEffectEvent(() => {
    const frame = viewport.current;
    if (!frame || steps.length === 0) return;
    if (fittedFrame?.width === frame.clientWidth && fittedFrame.height === frame.clientHeight) return;
    fit(false, 1, frame.clientWidth <= 480 ? 0.75 : 0);
  });
  useEffect(() => {
    const frame = viewport.current;
    if (!frame) return;
    const observer = new ResizeObserver(() => fitViewport());
    observer.observe(frame);
    return () => observer.disconnect();
  }, [layout.width, layout.height]);

  const offRoute = useCallback(
    (id: string): RouteVisibility | undefined => {
      if (selectedId == null || chain.has(id)) return undefined;
      return routeVisibility === "show" ? undefined : routeVisibility;
    },
    [chain, routeVisibility, selectedId],
  );

  return (
    <div
      ref={viewport}
      className="cr-graph"
      data-panning={panning}
      onPointerDown={onPanStart}
      role="presentation"
    >
      <div
        className="cr-graph__canvas"
        style={
          {
            "--cr-w": `${layout.width}px`,
            "--cr-h": `${layout.height}px`,
            "--cr-pan-x": `${pan.x}px`,
            "--cr-pan-y": `${pan.y}px`,
            "--cr-zoom": String(zoom),
          } as CSSProperties
        }
      >
        <svg
          width={layout.width}
          height={layout.height}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          fill="none"
          className="cr-flow__edges"
          aria-hidden
        >
          {layout.edges.map((edge) => {
            const dim = selectedId != null && !edge.lit && routeVisibility !== "show";
            if (dim && routeVisibility === "hide") return null;
            return (
              <g key={edge.id} className="cr-graph__edge" data-off-route={dim}>
                <path
                  className="cr-edge"
                  data-tone={edge.tone}
                  d={edge.d}
                  strokeWidth={edge.lit ? 2.2 : 1.5}
                  strokeDasharray={edge.tone === "backwards" ? "2 5" : edge.lit ? "8 6" : undefined}
                  fill="none"
                />
                {edge.arrow ? <path className="cr-edge-dot" data-tone={edge.tone} d={edge.arrow} /> : null}
              </g>
            );
          })}
        </svg>

        {steps.map((step) => {
          const at = layout.positions[step.id];
          if (!at) return null;
          const claims = step.claims ?? [];
          const evidence = [...new Set(claims.map(claim => claim.state))];
          return (
            <button
              key={step.id}
              ref={step.id === selectedId ? selectedNode : undefined}
              type="button"
              className="cr-graph__node focus-ring"
              aria-pressed={step.id === selectedId}
              data-off-route={offRoute(step.id)}
              style={
                {
                  "--cr-x": `${at.x}px`,
                  "--cr-y": `${at.y}px`,
                  ...(projectColor(step.project) ? { "--cr-dot": projectColor(step.project) as string } : {}),
                } as CSSProperties
              }
              data-step-id={step.id}
              onKeyDown={event => {
                const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
                if (!horizontal && event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                event.preventDefault();
                const direction = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
                const candidates = steps.flatMap(candidate => {
                  const pos = layout.positions[candidate.id];
                  if (!pos || offRoute(candidate.id) === "hide") return [];
                  const dx = pos.x - at.x, dy = pos.y - at.y;
                  const forward = direction * (horizontal ? dx : dy);
                  return forward > 0 ? [{ id: candidate.id, forward, offset: Math.abs(horizontal ? dy : dx) }] : [];
                });
                candidates.sort((a, b) => a.offset - b.offset || a.forward - b.forward || a.id.localeCompare(b.id));
                const next = candidates[0];
                if (next) event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
                  `button[data-step-id="${CSS.escape(next.id)}"]`
                )?.focus();
              }}
              onClick={() => onTrace(step.id)}
            >
              <ChartNodeFace title={step.title} status={graphStatusLabel(step, scopedIds)} state={step.state}>
                <ChartDot color={projectColor(step.project)} />
                <span className="cr-mono">{projectName(step.project)}</span>
              </ChartNodeFace>
              <span className="cr-node__foot">
                {claims.length ? (
                  <span className="cr-mono" title={claims.map(claim => `${claim.subject}: ${claim.state}`).join("\n")}>
                    {evidence.length === 1 ? `${claims.length} ${evidence[0]}` : `${claims.length} claims · mixed evidence`}
                  </span>
                ) : <span className="cr-mono">{ownerName(step.owner)}</span>}
                <span>{at.dependantCount > 0 ? `${at.dependantCount} downstream` : ""}</span>
              </span>
            </button>
          );
        })}

        {layout.rankLabels.map((rank) => (
          <span
            key={rank.depth}
            className="cr-graph__rank"
            style={
              {
                "--cr-x": `${rank.x}px`,
                "--cr-rank-y": `${layout.height - nodeHeight / 4}px`,
              } as CSSProperties
            }
          >
            {rank.label}
          </span>
        ))}
      </div>

      <div className="cr-graph__zoom">
        <CovenButton variant="ghost" density="compact" size="icon" type="button" className="focus-ring" aria-label="Zoom out" onClick={onZoomOut}>
          <Icon name="ph:minus" width={11} height={11} aria-hidden />
        </CovenButton>
        <span className="cr-mono">{Math.round(zoom * 100)}%</span>
        <CovenButton variant="ghost" density="compact" size="icon" type="button" className="focus-ring" aria-label="Zoom in" onClick={onZoomIn}>
          <Icon name="ph:plus" width={11} height={11} aria-hidden />
        </CovenButton>
        <CovenButton variant="ghost" density="compact" type="button" className="focus-ring" onClick={() => fit(false)}>
          Fit graph
        </CovenButton>
        <CovenButton variant="ghost" density="compact" type="button" className="focus-ring" onClick={onReset}>
          Reset
        </CovenButton>
        {selectedId && layout.positions[selectedId] && (
          <CovenButton variant="ghost" density="compact" type="button" className="focus-ring" onClick={() => fit(true)}>
            Fit selection
          </CovenButton>
        )}
      </div>
    </div>
  );
}
