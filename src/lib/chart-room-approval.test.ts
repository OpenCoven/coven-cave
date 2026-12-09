import assert from "node:assert/strict";
import test from "node:test";
import type { Card } from "./cave-board-types.ts";
import { recordedGateApprovals } from "./chart-room-approval.ts";
import { projectReplaySteps } from "./chart-room-replay.ts";

test("approval follows the resolved Board gate and its audit independently of attention", () => {
  const at = "2026-12-06T09:00:00Z";
  const gate = { id: "g", kind: "human", label: "Budget", state: "unresolved", origin: "human", createdAt: at } as const;
  const card = { id: "task", needsHuman: false, dependencies: [gate] } as Card;
  const outcome = () => recordedGateApprovals(card)[0].outcome;
  assert.equal(outcome(), "Awaiting approval");
  assert.equal(projectReplaySteps([card])[0].approvals?.[0].outcome, "Awaiting approval");
  card.dependencies = [{ ...gate, state: "resolved", resolvedBy: "Reviewer", resolvedAt: at, evidence: "Decision 17" }];
  assert.equal(outcome(), "Approval record incomplete");
  const audit = { taskId: card.id, resolvedDependencyId: gate.id, actor: "system", at, previousNextStep: null, nextStep: null };
  card.orchestrationAudit = [audit];
  assert.equal(outcome(), "Approval record incomplete");
  audit.actor = "Reviewer";
  assert.equal(outcome(), `Approved — recorded by Reviewer, ${at}`);
  for (const changed of [{ automated: true }, { actor: "Another recorder" }]) {
    card.orchestrationAudit = [audit, { ...audit, ...changed }];
    assert.equal(outcome(), "Approval record incomplete");
  }
  card.orchestrationAudit = [audit];
  card.dependencies[0].kind = "credential";
  assert.equal(outcome(), `Approved — recorded by Reviewer, ${at}`);
  for (const different of [{ taskId: "another" }, { resolvedDependencyId: "another" }]) {
    card.orchestrationAudit = [{ ...audit, ...different }];
    assert.equal(outcome(), "Approval record incomplete");
  }
  card.orchestrationAudit = [audit];
  card.dependencies[0].resolvedBy = "system";
  assert.equal(outcome(), "Approval record incomplete");
  card.dependencies[0].resolvedBy = "Reviewer";
  card.dependencies[0].evidence = " ";
  assert.equal(outcome(), "Approval record incomplete");
  card.dependencies[0].state = "waived";
  assert.equal(outcome(), "Waived by Reviewer");
});
