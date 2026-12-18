import type { FlowRunStepRecord } from "../flows.ts";
import { catalogNode } from "./flow-catalog.ts";
import type { FlowDoc, FlowNode } from "./flow-doc.ts";

export const FLOW_CUSTOM_DATA_MAX_ITEMS = 10;
export const FLOW_CUSTOM_DATA_KEY_MAX = 50;
export const FLOW_CUSTOM_DATA_VALUE_MAX = 512;

export function extractFlowCustomData(doc: FlowDoc): Record<string, string> {
  const entries: Array<[string, string]> = [];
  for (const node of doc.nodes) {
    if (node.type !== "data.execution") continue;
    const key = stringParam(node.params.key).slice(0, FLOW_CUSTOM_DATA_KEY_MAX);
    const value = stringParam(node.params.value).slice(0, FLOW_CUSTOM_DATA_VALUE_MAX);
    if (!key || !value) continue;
    entries.push([key, value]);
    if (entries.length >= FLOW_CUSTOM_DATA_MAX_ITEMS) break;
  }
  return Object.fromEntries(entries);
}

function stringParam(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function initialFlowRunSteps(flow: FlowDoc, order: readonly string[]): FlowRunStepRecord[] {
  const byId = new Map<string, { first: FlowNode; last: FlowNode }>();
  for (const node of flow.nodes) {
    // Older snapshots can repeat an ID. Status used the first match and type the last.
    byId.set(node.id, { first: byId.get(node.id)?.first ?? node, last: node });
  }

  let activeStepStarted = false;
  return order.map((id) => {
    const entry = byId.get(id);
    const node = entry?.first;
    const completedLocally = node && (catalogNode(node.type)?.isTrigger || node.type.startsWith("input."));
    const status = completedLocally ? "succeeded" : activeStepStarted ? "pending" : "running";
    if (status === "running") activeStepStarted = true;
    return { id, type: entry?.last.type ?? "unknown", status };
  });
}
