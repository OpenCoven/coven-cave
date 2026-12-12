import assert from "node:assert/strict";
import test from "node:test";
import { connect, emptyFlow, type FlowDoc } from "./flow-doc.ts";
import { applyFlowOps, parseFlowOpsPayload } from "./flow-ops.ts";
import { workflowCatalogSummary } from "./flow-builder-context.ts";
import { builderLayout, missingRequired, nodeSummary, stepDescription } from "./flow-builder-layout.ts";

const NOW = "2026-12-09T00:00:00.000Z";

function build(ops: unknown[]): FlowDoc {
  const parsed = parseFlowOpsPayload(JSON.stringify({ flow_id: "d", ops }));
  assert.ok(parsed.ok);
  return applyFlowOps(emptyFlow("d", "Test", NOW), parsed.ok ? parsed.payload : (null as never)).doc;
}

test("rows follow depth and branches read in catalog order", () => {
  const doc = build([
    { op: "set_trigger", type: "trigger.manual" },
    { op: "add_node", ref: "if", type: "logic.if", name: "Check", after: "manual" },
    { op: "add_node", type: "data.output", name: "No", after: "if", port: "false" },
    { op: "add_node", type: "data.output", name: "Yes", after: "if", port: "true" },
  ]);
  const layout = builderLayout(doc);
  assert.deepEqual(layout.layers.map((layer) => layer.map((node) => node.name)), [
    ["Manual Trigger"],
    ["Check"],
    ["Yes", "No"],
  ]);
  assert.deepEqual(layout.order.length, 4);
  const labels = layout.edges.map((edge) => edge.label).sort();
  assert.deepEqual(labels, [null, "false", "true"].sort((a, b) => String(a).localeCompare(String(b))));
});

test("a loop back to an earlier step is marked and does not break the rows", () => {
  let doc = build([
    { op: "set_trigger", type: "trigger.manual" },
    { op: "add_node", ref: "loop", type: "logic.loop", name: "Each", after: "manual" },
    { op: "add_node", ref: "work", type: "familiar", name: "Work", after: "loop", port: "loop" },
  ]);
  doc = connect(doc, "familiar", "main", "loop", "in");
  const layout = builderLayout(doc);
  assert.deepEqual(layout.layers.map((layer) => layer.map((node) => node.name)), [["Manual Trigger"], ["Each"], ["Work"]]);
  assert.deepEqual(layout.edges.filter((edge) => edge.loop).map((edge) => `${edge.source}->${edge.target}`), ["familiar->loop"]);
});

test("cards summarize their first meaningful setting and flag missing ones", () => {
  const doc = build([
    { op: "set_trigger", type: "trigger.schedule", params: { mode: "cron", cron: "0 9 * * 1-5" } },
    { op: "add_node", type: "familiar", name: "Draft", after: "schedule", params: { prompt: "Summarize the inbox" } },
  ]);
  const schedule = doc.nodes.find((node) => node.type === "trigger.schedule");
  const familiar = doc.nodes.find((node) => node.type === "familiar");
  assert.ok(schedule && familiar);
  assert.equal(nodeSummary(schedule), "Cron: 0 9 * * 1-5");
  assert.equal(nodeSummary(familiar), "Prompt: Summarize the inbox");
  assert.deepEqual(missingRequired(familiar), ["familiar"]);
});

test("step descriptions name the builder's controls, not the retired canvas's", () => {
  assert.equal(stepDescription("trigger.manual"), "Runs when you press Test.");
  assert.equal(stepDescription("http"), "Makes an outbound HTTP request.");
  assert.equal(stepDescription("not.a.step"), "not.a.step");
  // The familiar reads these descriptions in its catalog summary too.
  assert.doesNotMatch(workflowCatalogSummary().join("\n"), /\bExecute\b/);
});

test("swapping adjacent steps preserves the branch and the rest of the chain", async () => {
  const { moveChainStep } = await import("./flow-chain-order.ts");
  const doc = build([
    { op: "set_trigger", type: "trigger.manual" },
    { op: "add_node", type: "logic.if", name: "Check", after: "manual" },
    { op: "add_node", type: "http", name: "First", after: "Check", port: "false" },
    { op: "add_node", type: "familiar", name: "Second", after: "First" },
    { op: "add_node", type: "data.output", name: "End", after: "Second" },
  ]);
  const second = doc.nodes.find((node) => node.name === "Second")!;
  const first = doc.nodes.find((node) => node.name === "First")!;
  const moved = moveChainStep(doc, second.id, true);
  assert.ok(moved);
  assert.equal(moved.doc.edges.find((edge) => edge.sourceHandle === "false")?.target, second.id);
  assert.deepEqual(builderLayout(moved.doc).layers.flat().map((n) => n.name), ["Manual Trigger", "Check", "Second", "First", "End"]);
  const restored = moveChainStep(moved.doc, first.id, true);
  assert.deepEqual(restored?.doc.edges.map((e) => e.id).sort(), doc.edges.map((e) => e.id).sort());
  assert.equal(moveChainStep(doc, first.id, true), null);
});

test("joins, fan-out and disconnected steps cannot be silently rewired by a move", async () => {
  const { moveChainStep } = await import("./flow-chain-order.ts");
  const doc = build([
    { op: "set_trigger", type: "trigger.manual" },
    { op: "add_node", type: "http", name: "First", after: "manual" },
    { op: "add_node", type: "http", name: "Second", after: "First" },
    { op: "add_node", type: "http", name: "Loose" },
  ]);
  const [trigger, first, second, loose] = doc.nodes;
  assert.equal(moveChainStep(doc, loose.id, true), null);
  assert.equal(moveChainStep(connect(doc, loose.id, "main", second.id, "in"), second.id, true), null);
  assert.equal(moveChainStep(connect(doc, first.id, "main", loose.id, "in"), first.id, false), null);
  const unrelated = connect(doc, trigger.id, "main", loose.id, "in");
  const moved = moveChainStep(unrelated, second.id, true);
  assert.ok(moved);
  assert.deepEqual(moved.doc.edges.filter(edge => edge.target === loose.id), unrelated.edges.filter(edge => edge.target === loose.id));
});

test("a large chain with a return edge and long labels lays out each step once", () => {
  const sample = build([{ op: "add_node", type: "http", name: "Fetch" }]);
  const nodes = Array.from({ length: 300 }, (_, i) => ({ ...sample.nodes[0], id: "step-" + i, name: "Long name ".repeat(12) + i }));
  const edges = nodes.map((node, i) => ({
    id: "link-" + i, source: node.id, sourceHandle: "main", target: nodes[(i + 1) % nodes.length].id, targetHandle: "in",
  }));
  const layout = builderLayout({ ...sample, nodes, edges });
  assert.equal(new Set(layout.layers.flat().map(node => node.id)).size, nodes.length);
  assert.equal(layout.edges.length, edges.length);
  assert.equal(layout.edges.filter(edge => edge.loop).length, 1);
});
