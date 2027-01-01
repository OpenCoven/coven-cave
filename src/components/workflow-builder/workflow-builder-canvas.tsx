"use client";

// The builder canvas (#6821): a vertical chain of step cards in layered rows,
// drawn with plain DOM and an SVG connector layer measured from the real
// layout. No freeform drag in the MVP: the familiar and the "Add step"
// control place steps, and the layout follows the graph.

import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Icon } from "@/lib/icon";
import { catalogNode } from "@/lib/flow/flow-catalog";
import type { FlowDoc, FlowNode } from "@/lib/flow/flow-doc";
import { builderLayout, missingRequired, nodeSummary } from "@/lib/flow/flow-builder-layout";
import type { WorkflowStepProgressStatus } from "@/lib/workflow-step-progress";

export type StepRunState = WorkflowStepProgressStatus;

type ConnectorPath = {
  id: string;
  d: string;
  loop: boolean;
  label: string | null;
  labelX: number;
  labelY: number;
};

type Props = {
  doc: FlowDoc;
  selectedId: string | null;
  /** Steps the familiar just changed; briefly highlighted. */
  recentIds: ReadonlySet<string>;
  runStates: ReadonlyMap<string, StepRunState>;
  zoom: number;
  onSelect: (id: string | null) => void;
  onRemove: (id: string) => void;
  renderAddStep: (afterId: string, label: string) => ReactNode;
  empty: ReactNode;
};

const RUN_LABEL: Record<StepRunState, string> = {
  pending: "Waiting",
  active: "Running",
  succeeded: "Done",
  failed: "Failed",
};

export function WorkflowBuilderCanvas({ doc, selectedId, recentIds, runStates, zoom, onSelect, onRemove, renderAddStep, empty }: Props) {
  const layout = useMemo(() => builderLayout(doc), [doc]);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef(new Map<string, HTMLElement>());
  const emptyRef = useRef<HTMLDivElement>(null);
  const previous = useRef({ selectedId, order: layout.order });
  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = { selectedId, order: layout.order };
    if (selectedId || !last.selectedId || document.activeElement !== document.body) return;
    // The inspector's close and remove buttons disappear. Prefer the selected
    // card, then the next surviving step in reading order or the empty canvas.
    const index = last.order.indexOf(last.selectedId);
    const id = layout.order[Math.min(Math.max(0, index), layout.order.length - 1)];
    const target = cardRefs.current.get(last.selectedId) ?? cardRefs.current.get(id)
      ?? emptyRef.current?.querySelector<HTMLElement>("button:not(:disabled)");
    target?.focus();
  }, [layout.order, selectedId]);
  const [paths, setPaths] = useState<ConnectorPath[]>([]);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  const measure = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const box = (id: string) => {
      const element = cardRefs.current.get(id);
      if (!element) return null;
      // Offsets are pre-transform, so zoom does not skew the connectors.
      let left = 0;
      let top = 0;
      let node: HTMLElement | null = element;
      while (node && node !== stage) {
        left += node.offsetLeft;
        top += node.offsetTop;
        node = node.offsetParent as HTMLElement | null;
      }
      return { left, top, width: element.offsetWidth, height: element.offsetHeight };
    };
    const next: ConnectorPath[] = [];
    // Parallel outputs share endpoints. Spread their cubic control points
    // symmetrically, keeping each label on its own curve at t = 0.5.
    const groups = new Map<string, string[]>();
    for (const edge of layout.edges) {
      const pair = JSON.stringify([edge.source, edge.target]);
      const ids = groups.get(pair) ?? [];
      ids.push(edge.id);
      groups.set(pair, ids);
    }
    for (const edge of layout.edges) {
      const from = box(edge.source);
      const to = box(edge.target);
      if (!from || !to) continue;
      if (edge.loop) {
        const sx = from.left + from.width;
        const sy = from.top + from.height / 2;
        const tx = to.left + to.width;
        const ty = to.top + to.height / 2;
        const bulge = Math.max(sx, tx) + 40;
        next.push({ id: edge.id, loop: true, label: edge.label, d: `M ${sx} ${sy} C ${bulge} ${sy}, ${bulge} ${ty}, ${tx} ${ty}`, labelX: bulge, labelY: (sy + ty) / 2 });
        continue;
      }
      const sx = from.left + from.width / 2;
      const sy = from.top + from.height;
      const tx = to.left + to.width / 2;
      const ty = to.top;
      const bend = Math.max(24, (ty - sy) / 2);
      const parallel = groups.get(JSON.stringify([edge.source, edge.target]))!;
      const offset = (parallel.indexOf(edge.id) - (parallel.length - 1) / 2) * 80;
      next.push({
        id: edge.id,
        loop: false,
        label: edge.label,
        d: `M ${sx} ${sy} C ${sx + offset} ${sy + bend}, ${tx + offset} ${ty - bend}, ${tx} ${ty}`,
        labelX: (sx + tx) / 2 + offset * 0.75,
        labelY: (sy + ty) / 2,
      });
    }
    setPaths(next);
    setStageSize({ width: stage.scrollWidth, height: stage.scrollHeight });
  }, [layout]);

  useLayoutEffect(() => {
    measure();
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(stage);
    return () => observer.disconnect();
  }, [measure]);

  const focusStep = (id: string | undefined) => {
    if (!id) return;
    cardRefs.current.get(id)?.focus();
  };

  const onCardKeyDown = (event: KeyboardEvent<HTMLElement>, node: FlowNode) => {
    const index = layout.order.indexOf(node.id);
    const row = layout.layers.findIndex((layer) => layer.some((candidate) => candidate.id === node.id));
    const column = layout.layers[row]?.findIndex((candidate) => candidate.id === node.id) ?? 0;
    switch (event.key) {
      case "Enter":
      case " ":
        event.preventDefault();
        onSelect(node.id);
        return;
      case "Delete":
      case "Backspace":
        event.preventDefault();
        focusStep(layout.order[index + 1] ?? layout.order[index - 1]);
        onRemove(node.id);
        return;
      case "ArrowDown": {
        event.preventDefault();
        const below = layout.layers[row + 1];
        focusStep(below?.[Math.min(column, below.length - 1)]?.id);
        return;
      }
      case "ArrowUp": {
        event.preventDefault();
        const above = layout.layers[row - 1];
        focusStep(above?.[Math.min(column, above.length - 1)]?.id);
        return;
      }
      case "ArrowRight":
        event.preventDefault();
        focusStep(layout.layers[row]?.[column + 1]?.id);
        return;
      case "ArrowLeft":
        event.preventDefault();
        focusStep(layout.layers[row]?.[column - 1]?.id);
        return;
      default:
    }
  };

  if (layout.layers.length === 0) return <div ref={emptyRef} className="wfb-canvas wfb-canvas--empty">{empty}</div>;

  return (
    <div className="wfb-canvas" onClick={(event) => { if (event.target === event.currentTarget) onSelect(null); }}>
      <div
        ref={stageRef}
        className="wfb-canvas__stage"
        // Zoom is a runtime value; the CSS reads it from this property.
        style={{ "--wfb-zoom": zoom, transformOrigin: zoom > 1 ? "top left" : undefined } as CSSProperties}
      >
        <svg
          className="wfb-canvas__wires"
          width={stageSize.width}
          height={stageSize.height}
          aria-hidden="true"
          focusable="false"
        >
          {paths.map((path) => (
            <path key={path.id} d={path.d} className="wfb-canvas__wire" data-loop={path.loop || undefined} />
          ))}
        </svg>
        {paths.filter((path) => path.label).map((path) => (
          <span
            key={`label-${path.id}`}
            className="wfb-canvas__branch"
            aria-hidden="true"
            style={{ left: path.labelX, top: path.labelY }}
          >
            {path.label}
          </span>
        ))}
        <ol className="wfb-canvas__rows" aria-label={`Steps in ${doc.name}`}>
          {layout.layers.map((layer, rowIndex) => (
            <li key={rowIndex} className="wfb-canvas__row">
              <ul className="wfb-canvas__row-steps">
                {layer.map((node) => (
                  <li key={node.id} className="wfb-canvas__cell reveal-scope">
                    <StepCard
                      node={node}
                      incoming={[...new Set(doc.edges.filter((edge) => edge.target === node.id).map((edge) => edge.source))].map((source) => doc.nodes.find((candidate) => candidate.id === source)?.name ?? source)}
                      selected={node.id === selectedId}
                      recent={recentIds.has(node.id)}
                      runState={runStates.get(node.id) ?? null}
                      onSelect={() => onSelect(node.id)}
                      onKeyDown={(event) => onCardKeyDown(event, node)}
                      cardRef={(element) => {
                        if (element) cardRefs.current.set(node.id, element);
                        else cardRefs.current.delete(node.id);
                      }}
                    />
                    {(catalogNode(node.type)?.outputs.length ?? 0) > 0 ? (
                      <div className="wfb-canvas__add reveal-on-hover">{renderAddStep(node.id, node.name)}</div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function StepCard({
  node,
  incoming,
  selected,
  recent,
  runState,
  onSelect,
  onKeyDown,
  cardRef,
}: {
  node: FlowNode;
  incoming: string[];
  selected: boolean;
  recent: boolean;
  runState: StepRunState | null;
  onSelect: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  cardRef: (element: HTMLElement | null) => void;
}) {
  const def = catalogNode(node.type);
  const missing = missingRequired(node);
  const description = [
    def?.label ?? node.type,
    incoming.length ? `after ${incoming.join(" and ")}` : null,
    missing.length ? `needs ${missing.join(", ")}` : null,
    node.disabled ? "disabled" : null,
    runState ? RUN_LABEL[runState].toLowerCase() : null,
  ].filter(Boolean).join(", ");
  return (
    <button
      ref={cardRef}
      type="button"
      className="wfb-step focus-ring"
      data-category={def?.category ?? "data"}
      data-selected={selected || undefined}
      data-recent={recent || undefined}
      data-disabled={node.disabled || undefined}
      data-run={runState ?? undefined}
      aria-pressed={selected}
      aria-label={`${node.name}. ${description}`}
      onClick={onSelect}
      onKeyDown={onKeyDown}
    >
      <span className="wfb-step__icon" aria-hidden="true">
        {def ? <Icon name={def.icon} /> : null}
      </span>
      <span className="wfb-step__body">
        <span className="wfb-step__title-row">
          <span className="wfb-step__name">{node.name}</span>
          <span className="wfb-step__type">{def?.isTrigger ? "Trigger" : def?.label ?? node.type}</span>
        </span>
        <span className="wfb-step__summary">{nodeSummary(node)}</span>
        {missing.length || node.disabled || runState ? (
          <span className="wfb-step__meta">
            {missing.length ? (
              <span className="wfb-step__flag" data-tone="warning">
                <Icon name="ph:warning" aria-hidden /> Needs {missing.join(", ")}
              </span>
            ) : null}
            {node.disabled ? <span className="wfb-step__flag" data-tone="muted">Disabled</span> : null}
            {runState ? (
              <span className="wfb-step__flag" data-tone={runState === "failed" ? "danger" : runState === "succeeded" ? "success" : "info"}>
                <span className="wfb-step__dot" aria-hidden="true" /> {RUN_LABEL[runState]}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
    </button>
  );
}
