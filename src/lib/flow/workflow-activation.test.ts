import assert from "node:assert/strict";
import test from "node:test";
import { humanRrule } from "../automations/human-rrule.ts";
import { parseCodexRrule } from "../codex-automation-form.ts";
import { emptyFlow, type FlowDoc } from "./flow-doc.ts";
import { schedulePlan, scheduleRule } from "./workflow-activation.ts";

function flow(): FlowDoc {
  const position = { x: 0, y: 0 };
  return {
    ...emptyFlow("test", "Test", "2026-01-01T00:00:00Z"),
    nodes: [
      { type: "trigger.schedule", id: "a", name: "Schedule", position, params: { mode: "interval", everyMinutes: 60 } },
      { type: "familiar", id: "b", name: "Step", position, params: { familiar: "test", prompt: "Hello" } },
    ],
    edges: [{ id: "e", source: "a", target: "b", sourceHandle: "main", targetHandle: "in" }],
  };
}

test("whole-hour intervals map to explicit slots, never truncated minutes", () => {
  const doc = flow();
  doc.nodes[0].params.everyMinutes = 360;
  assert.deepEqual(schedulePlan(doc), { familiarId: "test", prompt: "Hello", rrule: "FREQ=DAILY;BYHOUR=0,6,12,18" });
  for (const minutes of [0, 30, 61, 90, 300, 1441, -60, "bad"]) {
    doc.nodes[0].params.everyMinutes = minutes;
    assert.equal(scheduleRule(doc.nodes[0]), null);
  }
});

test("weekly schedules preserve weekdays, Sunday aliases and hours", () => {
  const trigger = flow().nodes[0];
  trigger.params = { mode: "cron", cron: "0 9,18 * * 1-5" };
  assert.equal(scheduleRule(trigger), "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9,18");
  trigger.params.cron = "0 0 * * 0,7";
  assert.equal(scheduleRule(trigger), "FREQ=WEEKLY;BYDAY=SU;BYHOUR=0");
  for (const cron of ["30 9 * * *", "0 24 * * *", "0 9 1 * *", "0 9 * 3 *", "0 9 * * 8", "0 9 * * 5-1", "0 9 * *", ""]) {
    trigger.params.cron = cron;
    assert.equal(scheduleRule(trigger), null);
  }
});

test("a webhook never falls back to a schedule or publishes a route", () => {
  const doc = flow();
  doc.nodes[0].type = "trigger.webhook";
  assert.match(String(schedulePlan(doc)), /cannot receive this webhook/);
});

const cases: Record<string, (doc: FlowDoc) => void> = {
  branch: doc => doc.nodes.push({ ...doc.nodes[1], id: "c" }),
  duplicate: doc => doc.edges.push({ ...doc.edges[0], id: "f" }),
  reversed: doc => { doc.edges[0].source = "b"; },
  port: doc => { doc.edges[0].targetHandle = "in-2"; },
  disabled: doc => { doc.nodes[1].disabled = true; },
  settings: doc => { doc.nodes[1].settings = { retryOnFail: true }; },
  pin: doc => { doc.nodes[1].pinnedData = "test"; },
  missing: doc => { doc.nodes[1].params.familiar = ""; },
  expression: doc => { doc.nodes[1].params.prompt = "{{input}}"; },
  redacted: doc => { doc.executionData = { redactProduction: true }; },
};
for (const [name, change] of Object.entries(cases)) {
  test("refuses a lossy mapping — " + name, () => {
    const doc = flow();
    change(doc);
    assert.equal(typeof schedulePlan(doc), "string");
  });
}

test("Routines displays all hours and preserves them when editing", () => {
  const rule = scheduleRule(flow().nodes[0]);
  assert.equal(humanRrule(rule), "Every hour");
  assert.equal(humanRrule("FREQ=DAILY;BYHOUR=9,17"), "Daily at 09:00, 17:00");
  assert.equal(parseCodexRrule(rule).mode, "raw");
  assert.equal(parseCodexRrule(rule).raw, rule);
});
