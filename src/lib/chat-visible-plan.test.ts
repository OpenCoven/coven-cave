import assert from "node:assert/strict";
import test from "node:test";
import { latestChatPlan, PLAN_REQUEST } from "./chat-visible-plan.ts";

test("a Plan-mode answer survives later messages and is scoped to the visible branch", () => {
  const turns = [
    { role: "user", text: PLAN_REQUEST + "\n\nImprove the inspector" },
    { role: "assistant", text: "1. Measure the inspector.\n2. Check navigation." },
    { role: "user", text: "What changed?" },
    { role: "assistant", text: "1. Size\n2. Position" },
  ] as const;
  assert.deepEqual(latestChatPlan(turns), { text: turns[1].text });
  assert.equal(latestChatPlan(turns.slice(2)), null);
  assert.equal(latestChatPlan([turns[0], { ...turns[1], pending: true }]), null);
});
test("explicit plan updates replace the previous plan only on observed success", () => {
  const tool = { name: "functions.update_plan", id: "plan", input: JSON.stringify({plan: [{step:"Verify focus", status:"in_progress"}]}), status: "ok" } as const;
  const turn = {role:"assistant", text:"", tools:[tool]} as const;
  assert.deepEqual(latestChatPlan([{...turn, tools:[tool]}]), {steps:[{label:"Verify focus",status:"In progress"}]});
  assert.equal(latestChatPlan([{...turn, tools:[{...tool,status:"rejected"}]}]), null);
  assert.deepEqual(latestChatPlan([{role:"assistant",text:"<proposed_plan>\nCheck focus.\n</proposed_plan>"}]),{text:"Check focus."});
});
