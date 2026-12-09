// Layered layout for the workflow builder canvas (#6821).
//
// The builder draws a vertical chain rather than a freeform canvas: each
// layer is one row of steps, a step sits one row below the deepest step that
// leads into it, and branches fan out side by side. Cycles (Loop steps) are
// cut where they close so every step still gets a row.

import { catalogNode } from "./flow-catalog.ts";
import type { FlowDoc, FlowNode } from "./flow-doc.ts";

export type BuilderLayoutEdge = {
  id: string;
  source: string;
  target: string;
  /** Branch label when the source has more than one output (true, approved…). */
  label: string | null;
  /** True for an edge that closes a loop back to an earlier row. */
  loop: boolean;
};

export type BuilderLayout = {
  layers: FlowNode[][];
  edges: BuilderLayoutEdge[];
  /** Step ids in reading order (row by row), for keyboard navigation. */
  order: string[];
};

export function builderLayout(doc: FlowDoc): BuilderLayout {
  const nodes = doc.nodes.filter((node) => !node.sticky);
  const ids = new Set(nodes.map((node) => node.id));
  const edges = doc.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target));
  const outgoing = new Map<string, string[]>();
  for (const node of nodes) outgoing.set(node.id, []);
  for (const edge of edges) outgoing.get(edge.source)?.push(edge.target);

  // Depth-first from roots (triggers first) to find back edges, so a loop
  // does not push its own start downward forever.
  const roots = [...nodes]
    .filter((node) => !edges.some((edge) => edge.target === node.id))
    .sort(compareForRoots);
  const state = new Map<string, "visiting" | "done">();
  const backEdges = new Set<string>();
  const visit = (id: string) => {
    state.set(id, "visiting");
    for (const edge of edges.filter((candidate) => candidate.source === id)) {
      const seen = state.get(edge.target);
      if (seen === "visiting") backEdges.add(edge.id);
      else if (!seen) visit(edge.target);
    }
    state.set(id, "done");
  };
  for (const root of roots) if (!state.has(root.id)) visit(root.id);
  for (const node of [...nodes].sort(compareForRoots)) if (!state.has(node.id)) visit(node.id);

  // Longest-path depth over the remaining acyclic edges.
  const forward = edges.filter((edge) => !backEdges.has(edge.id));
  const depth = new Map<string, number>(nodes.map((node) => [node.id, 0]));
  const indegree = new Map<string, number>(nodes.map((node) => [node.id, 0]));
  for (const edge of forward) indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
  const queue = nodes.filter((node) => (indegree.get(node.id) ?? 0) === 0).sort(compareForRoots).map((node) => node.id);
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const id = queue[cursor];
    for (const edge of forward.filter((candidate) => candidate.source === id)) {
      depth.set(edge.target, Math.max(depth.get(edge.target) ?? 0, (depth.get(id) ?? 0) + 1));
      const remaining = (indegree.get(edge.target) ?? 1) - 1;
      indegree.set(edge.target, remaining);
      if (remaining === 0) queue.push(edge.target);
    }
  }

  const layers: FlowNode[][] = [];
  for (const node of nodes) {
    const row = depth.get(node.id) ?? 0;
    (layers[row] ??= []).push(node);
  }
  const compact = layers.filter((layer): layer is FlowNode[] => Array.isArray(layer) && layer.length > 0);
  // Within a row, follow the parent's branch order (true before false), then
  // canvas position, so branches read left to right as the catalog lists them.
  const branchRank = new Map<string, number>();
  for (const edge of forward) {
    const ports = catalogNode(doc.nodes.find((node) => node.id === edge.source)?.type ?? "")?.outputs ?? [];
    const rank = ports.findIndex((port) => port.id === edge.sourceHandle);
    if (!branchRank.has(edge.target)) branchRank.set(edge.target, rank < 0 ? 0 : rank);
  }
  for (const layer of compact) {
    layer.sort((a, b) =>
      (branchRank.get(a.id) ?? 0) - (branchRank.get(b.id) ?? 0) ||
      a.position.x - b.position.x ||
      a.id.localeCompare(b.id),
    );
  }

  return {
    layers: compact,
    edges: edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      label: branchLabel(doc, edge.source, edge.sourceHandle),
      loop: backEdges.has(edge.id),
    })),
    order: compact.flat().map((node) => node.id),
  };
}

function branchLabel(doc: FlowDoc, sourceId: string, port: string): string | null {
  const source = doc.nodes.find((node) => node.id === sourceId);
  const outputs = catalogNode(source?.type ?? "")?.outputs ?? [];
  if (outputs.length < 2) return null;
  const match = outputs.find((output) => output.id === port);
  return match?.label ?? port;
}

function compareForRoots(a: FlowNode, b: FlowNode): number {
  const triggerA = catalogNode(a.type)?.isTrigger ? 0 : 1;
  const triggerB = catalogNode(b.type)?.isTrigger ? 0 : 1;
  return triggerA - triggerB || a.position.y - b.position.y || a.position.x - b.position.x || a.id.localeCompare(b.id);
}

/** One-line summary of a step's key settings for its card. */
/**
 * Catalog copy written for the retired Flow canvas names its old controls
 * ("Execute"). The builder's own wording for those steps.
 */
const BUILDER_DESCRIPTION: Record<string, string> = {
  "trigger.manual": "Runs when you press Test.",
};

export function stepDescription(type: string): string {
  return BUILDER_DESCRIPTION[type] ?? catalogNode(type)?.description ?? type;
}

export function nodeSummary(node: FlowNode): string {
  const def = catalogNode(node.type);
  if (!def) return "";
  if (node.type === "trigger.schedule") {
    return node.params.mode === "cron"
      ? `Cron: ${String(node.params.cron ?? "").trim() || "not set"}`
      : `Every ${String(node.params.everyMinutes ?? 60)} minutes`;
  }
  for (const field of def.params) {
    const value = node.params[field.key];
    if (value === undefined || value === "" || field.control === "familiar") continue;
    const text = String(value).replace(/\s+/g, " ").trim();
    if (!text || text === "{}") continue;
    return `${field.label.replace(/\s*\(.*\)$/, "")}: ${text.length > 90 ? `${text.slice(0, 89)}…` : text}`;
  }
  return stepDescription(node.type);
}

/** Required settings this step still needs before it can run. */
export function missingRequired(node: FlowNode): string[] {
  const def = catalogNode(node.type);
  const required = new Set([...(node.requiredParams ?? []), ...(def?.params.filter((field) => field.control === "familiar" && node.type !== "trigger.chat").map((field) => field.key) ?? [])]);
  return [...required].filter((key) => {
    const value = node.params[key];
    return value === undefined || (typeof value === "string" && !value.trim());
  });
}
