import assert from "node:assert/strict";
import test from "node:test";
import { emptyFlow, type FlowDoc } from "./flow-doc.ts";
import {
  applyFlowOps,
  flowOpsBatchKey,
  parseFlowOpsPayload,
  type FlowOpsPayload,
} from "./flow-ops.ts";

const NOW = "2026-12-09T00:00:00.000Z";

function draft(): FlowDoc {
  return emptyFlow("draft-1", "Untitled workflow", NOW);
}

function payload(ops: unknown[], extra: Record<string, unknown> = {}): FlowOpsPayload {
  const parsed = parseFlowOpsPayload(JSON.stringify({ flow_id: "draft-1", ops, ...extra }));
  assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.error);
  return (parsed as { ok: true; payload: FlowOpsPayload }).payload;
}

function edgesOf(doc: FlowDoc): string[] {
  return doc.edges.map((edge) => `${edge.source}:${edge.sourceHandle}->${edge.target}`).sort();
}

test("parse accepts snake_case wire keys and normalizes them", () => {
  const parsed = parseFlowOpsPayload(JSON.stringify({
    id: "b1",
    flow_id: "draft-1",
    base_revision: 3,
    summary: "Start on a schedule",
    ops: [
      { op: "set_trigger", type: "trigger.schedule", params: { mode: "cron", cron: "0 9 * * 1" } },
      { op: "connect", from: "a", to: "b", from_port: "true", to_port: "in" },
    ],
  }));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.payload.flowId, "draft-1");
  assert.equal(parsed.payload.baseRevision, 3);
  assert.equal(parsed.payload.id, "b1");
  assert.deepEqual(parsed.payload.ops[1], { op: "connect", from: "a", to: "b", port: "true", toPort: "in" });
});

test("parse rejects malformed blocks with a readable reason", () => {
  assert.match(errorOf("not json"), /valid JSON/);
  assert.match(errorOf("[]"), /JSON object/);
  assert.match(errorOf(JSON.stringify({ ops: [{ op: "set_name", name: "x" }] })), /flow_id/);
  assert.match(errorOf(JSON.stringify({ flow_id: "d", ops: [] })), /no operations/);
  assert.match(errorOf(JSON.stringify({ flow_id: "d", ops: [{ op: "explode" }] })), /Operation 1: unknown operation "explode"/);
  assert.match(errorOf(JSON.stringify({ flow_id: "d", ops: [{ op: "add_node", type: "familiar", params: { prompt: { nested: 1 } } }] })), /text, a number, or true\/false/);
  const tooMany = Array.from({ length: 41 }, () => ({ op: "set_name", name: "x" }));
  assert.match(errorOf(JSON.stringify({ flow_id: "d", ops: tooMany })), /more than 40/);
});

function errorOf(raw: string): string {
  const parsed = parseFlowOpsPayload(raw);
  assert.equal(parsed.ok, false);
  return parsed.ok ? "" : parsed.error;
}

test("a batch builds a trigger → AI → decision chain with refs and labelled branches", () => {
  const result = applyFlowOps(draft(), payload([
    { op: "set_name", name: "Refund triage" },
    { op: "set_trigger", type: "trigger.webhook", params: { path: "/refunds" } },
    { op: "add_node", ref: "classify", type: "ai.classify", name: "Classify request", after: "webhook", params: { categories: "refund\nquestion" } },
    { op: "add_node", ref: "check", type: "logic.if", name: "Is it eligible?", after: "classify", port: "a", params: { condition: "{{ $json.total }} < 100" } },
    { op: "add_node", ref: "reply", type: "familiar", name: "Draft reply", after: "check", port: "true" },
    { op: "add_node", type: "human.gate", name: "Ask me", after: "check", port: "false" },
  ]));
  assert.equal(result.appliedCount, 6, JSON.stringify(result.results, null, 2));
  assert.equal(result.doc.name, "Refund triage");
  const byName = Object.fromEntries(result.doc.nodes.map((node) => [node.name, node]));
  assert.equal(byName["Classify request"].params.categories, "refund\nquestion");
  assert.deepEqual(edgesOf(result.doc), [
    `${byName["Classify request"].id}:a->${byName["Is it eligible?"].id}`,
    `${byName["Is it eligible?"].id}:false->${byName["Ask me"].id}`,
    `${byName["Is it eligible?"].id}:true->${byName["Draft reply"].id}`,
    `${byName["Webhook"].id}:main->${byName["Classify request"].id}`,
  ].sort());
  assert.deepEqual(result.results.map((entry) => entry.label), [
    "Named the workflow “Refund triage”",
    "Set the trigger to Webhook",
    "Added Classify request after Webhook",
    "Added Is it eligible? after Classify request (a)",
    "Added Draft reply after Is it eligible? (true)",
    "Added Ask me after Is it eligible? (false)",
  ]);
  // Vertical tidy: each layer sits below the one before it.
  const y = (name: string) => byName[name].position.y;
  assert.ok(y("Webhook") < y("Classify request"));
  assert.ok(y("Classify request") < y("Is it eligible?"));
  assert.ok(y("Is it eligible?") < y("Draft reply"));
});

test("add_node after a step inserts it before what already followed", () => {
  const built = applyFlowOps(draft(), payload([
    { op: "set_trigger", type: "trigger.manual" },
    { op: "add_node", ref: "send", type: "http", name: "Send email", after: "manual" },
  ])).doc;
  const inserted = applyFlowOps(built, payload([
    { op: "add_node", type: "human.gate", name: "Approve send", after: "manual" },
  ])).doc;
  const gate = inserted.nodes.find((node) => node.name === "Approve send");
  const send = inserted.nodes.find((node) => node.name === "Send email");
  assert.ok(gate && send);
  assert.deepEqual(edgesOf(inserted), [`${gate.id}:approved->${send.id}`, `manual:main->${gate.id}`].sort());
});

test("invalid ops are rejected with a reason and later ops still apply", () => {
  const result = applyFlowOps(draft(), payload([
    { op: "add_node", type: "crm.salesforce" },
    { op: "add_node", type: "trigger.schedule" },
    { op: "add_node", ref: "x", type: "familiar", params: { temperature: 0.4 } },
    { op: "add_node", type: "logic.wait", params: { seconds: "ninety" } },
    { op: "add_node", type: "http", params: { method: "FETCH" } },
    { op: "add_node", type: "data.set", params: { fields: "{not json" } },
    { op: "add_node", type: "logic.wait", params: { seconds: "90" } },
    { op: "connect", from: "ghost", to: "wait" },
  ]));
  assert.deepEqual(result.results.map((entry) => entry.status), [
    "rejected", "rejected", "rejected", "rejected", "rejected", "rejected", "applied", "rejected",
  ]);
  assert.match(result.results[0].reason ?? "", /isn't a step type/);
  assert.match(result.results[1].reason ?? "", /set_trigger/);
  assert.match(result.results[2].reason ?? "", /no “temperature” setting\. Settings: familiar, prompt/);
  assert.match(result.results[3].reason ?? "", /needs a number/);
  assert.match(result.results[4].reason ?? "", /choose one of GET, POST/);
  assert.match(result.results[5].reason ?? "", /valid JSON/);
  assert.equal(result.doc.nodes[0].params.seconds, 90, "numeric strings are coerced for number fields");
  assert.match(result.results[7].reason ?? "", /no step “ghost”/);
});

test("set_trigger replaces the existing trigger and keeps what it started", () => {
  const built = applyFlowOps(draft(), payload([
    { op: "set_trigger", type: "trigger.manual" },
    { op: "add_node", type: "familiar", name: "Summarize", after: "manual" },
  ])).doc;
  const result = applyFlowOps(built, payload([
    { op: "set_trigger", type: "trigger.schedule", params: { mode: "cron", cron: "0 9 * * 1-5" } },
  ]));
  assert.equal(result.appliedCount, 1);
  const types = result.doc.nodes.map((node) => node.type).sort();
  assert.deepEqual(types, ["familiar", "trigger.schedule"]);
  const schedule = result.doc.nodes.find((node) => node.type === "trigger.schedule");
  assert.equal(schedule?.params.cron, "0 9 * * 1-5");
  assert.deepEqual(edgesOf(result.doc), [`${schedule?.id}:main->familiar`]);

  const again = applyFlowOps(result.doc, payload([
    { op: "set_trigger", type: "trigger.schedule", params: { mode: "cron", cron: "0 9 * * 1-5" } },
  ]));
  assert.equal(again.results[0].status, "skipped");
  assert.equal(again.doc, result.doc);
});

test("a first trigger connects to the first unconnected step", () => {
  const built = applyFlowOps(draft(), payload([{ op: "add_node", type: "familiar", name: "Summarize" }])).doc;
  const result = applyFlowOps(built, payload([{ op: "set_trigger", type: "trigger.chat" }]));
  assert.deepEqual(edgesOf(result.doc), ["chat:main->familiar"]);
});

test("remove_node heals a single-parent chain; steps resolve by id or unique name", () => {
  const built = applyFlowOps(draft(), payload([
    { op: "set_trigger", type: "trigger.manual" },
    { op: "add_node", ref: "a", type: "familiar", name: "Gather", after: "manual" },
    { op: "add_node", ref: "b", type: "logic.wait", name: "Pause", after: "a" },
    { op: "add_node", type: "data.output", name: "Done", after: "b" },
  ])).doc;
  const result = applyFlowOps(built, payload([{ op: "remove_node", node: "pause" }]));
  assert.equal(result.results[0].label, "Removed Pause");
  assert.deepEqual(edgesOf(result.doc), ["familiar:main->output", "manual:main->familiar"]);
});

test("update, rename, connect and disconnect report skips for no-ops", () => {
  const built = applyFlowOps(draft(), payload([
    { op: "set_trigger", type: "trigger.manual" },
    { op: "add_node", type: "familiar", name: "Gather", after: "manual", params: { prompt: "Collect" } },
  ])).doc;
  const result = applyFlowOps(built, payload([
    { op: "update_params", node: "Gather", params: { prompt: "Collect" } },
    { op: "update_params", node: "Gather", params: { prompt: "Collect open refunds" } },
    { op: "rename_node", node: "familiar", name: "Gather refunds" },
    { op: "connect", from: "manual", to: "Gather refunds" },
    { op: "disconnect", from: "manual", to: "Gather refunds" },
    { op: "disconnect", from: "manual", to: "Gather refunds" },
    { op: "connect", from: "Gather refunds", to: "Gather refunds" },
  ]));
  assert.deepEqual(result.results.map((entry) => entry.status), [
    "skipped", "applied", "applied", "skipped", "applied", "skipped", "rejected",
  ]);
  assert.equal(result.results[1].label, "Updated prompt on Gather");
  assert.equal(result.doc.edges.length, 0);
});

test("protected steps keep a person's later edit", () => {
  const built = applyFlowOps(draft(), payload([
    { op: "set_trigger", type: "trigger.manual" },
    { op: "add_node", type: "familiar", name: "Gather", after: "manual" },
  ])).doc;
  const result = applyFlowOps(
    built,
    payload([
      { op: "update_params", node: "Gather", params: { prompt: "Overwrite" } },
      { op: "remove_node", node: "Gather" },
      { op: "add_node", type: "data.output", after: "Gather" },
    ]),
    { protectedNodeIds: new Set(["familiar"]) },
  );
  assert.deepEqual(result.results.map((entry) => entry.status), ["rejected", "rejected", "applied"]);
  assert.match(result.results[0].reason ?? "", /your edit was kept/);
});

test("a stale connect cannot restore a connection removed by the person", () => {
  const built = applyFlowOps(draft(), payload([
    { op: "set_trigger", type: "trigger.manual" },
    { op: "add_node", type: "familiar", name: "Gather" },
  ])).doc;
  const result = applyFlowOps(built, payload([{ op: "connect", from: "manual", to: "Gather" }]), { protectedNodeIds: new Set(["familiar"]) });
  assert.equal(result.results[0].status, "rejected");
  assert.deepEqual(result.doc.edges, []);
});

test("a stale insertion cannot refill a manually cleared output", () => {
  const built = applyFlowOps(draft(), payload([{ op: "set_trigger", type: "trigger.manual" }])).doc;
  const result = applyFlowOps(built, payload([{ op: "add_node", type: "http", name: "Fetch", after: "manual" }]), {
    protectedOutputPorts: new Set([JSON.stringify([built.nodes[0].id, "main"])]),
  });
  assert.equal(result.results[0].status, "rejected");
  assert.deepEqual(result.doc, built);
});

test("batch keys prefer the familiar's id and fall back to a content hash", () => {
  const raw = JSON.stringify({ flow_id: "draft-1", ops: [{ op: "set_name", name: "A" }] });
  const parsed = parseFlowOpsPayload(raw);
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  const key = flowOpsBatchKey(parsed.payload, raw);
  assert.match(key, /^draft-1:[0-9a-z]+$/);
  assert.equal(flowOpsBatchKey(parsed.payload, `${raw}\n`), key, "trailing whitespace doesn't change the key");
  assert.equal(flowOpsBatchKey({ ...parsed.payload, id: "b7" }, raw), "draft-1:b7");
});
