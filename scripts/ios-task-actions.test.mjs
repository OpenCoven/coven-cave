import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readIosAppModelSource } from "./lib/read-ios-app-model.mjs";

const client = await readFile(
  new URL("../apps/ios/CovenCave/CovenCave/Networking/CaveClient.swift", import.meta.url),
  "utf8",
);
const model = readIosAppModelSource();

// Client speaks the board mutation contract.
assert.match(
  client,
  /func updateTask\(cardId: String, status: CardStatus\? = nil, priority: CardPriority\? = nil,\s*steps: \[CardStep\]\? = nil, notes: String\? = nil\) async throws -> BoardCard/,
  "CaveClient should expose updateTask(status:priority:steps:notes:)",
);
assert.match(
  client,
  /func updateTaskProject\(cardId: String, projectId: String\) async throws -> BoardCard/,
  "CaveClient should expose the idempotent projectId PATCH helper for recovery moves",
);
assert.match(
  client,
  /func deleteTask\(cardId: String\) async throws \{[\s\S]*method: "DELETE"/,
  "CaveClient.deleteTask should DELETE /api/board/{id}",
);
assert.match(
  client,
  /private func patchTask\(cardId: String, payload: Data\) async throws -> BoardCard/,
  "PATCH plumbing should funnel through a shared patchTask helper",
);

// Model exposes optimistic actions that revert on failure.
for (const fn of ["requestTaskStatus", "requestTaskPriority", "requestTaskProjectMove", "deleteTask"]) {
  assert.match(model, new RegExp(`func ${fn}\\(`), `AppModel should expose ${fn}`);
}
assert.match(
  model,
  /(?:private )?final class TaskMutationCoordinator[\s\S]*previousTask\?\.cancel\(\)[\s\S]*_ = await previousTask\?\.result/,
  "task mutations should single-flight by card+field, cancelling the older request before the newer one sends",
);
assert.match(
  model,
  /func requestTaskProjectMove\([\s\S]*_ card: BoardCard,[\s\S]*applyTask\(id: card\.id\) \{ \$0\.projectId = projectId \}[\s\S]*scheduleTaskMutationRequest\(mutation\)/,
  "task recovery moves should optimistically patch projectId and reconcile through the client helper",
);
assert.match(
  model,
  /private func performTaskProjectMutation\([\s\S]*client\.updateTaskProject\(cardId: cardId, projectId: projectId\)/,
  "task recovery moves should PATCH projectId through the project helper once their lane reaches the network",
);
assert.match(
  model,
  /private func performTaskProjectMutation\([\s\S]*repairTaskChatScopeAfterProjectMove\(cardId: cardId\)[\s\S]*reportTaskMoveRepairIssue/,
  "task recovery moves should surface stale-chat repair failures instead of silently keeping a mismatched link",
);
assert.match(
  model,
  /func deleteTask\(_ card: BoardCard\) async \{[\s\S]*tasks\.remove\(at: index\)[\s\S]*catch[\s\S]*reinsertTask\(removed, at: index\)/,
  // Same intent; the revert narrowed from the whole array to this one card, and
  // a removed card must be reinserted rather than edited in place (cave-rlmot).
  "deleteTask should optimistically remove and revert on failure",
);
assert.match(
  model,
  /private func applyTask\(id: String, _ mutate: \(inout BoardCard\) -> Void\)/,
  "AppModel should have an applyTask mutation helper",
);

console.log("ios-task-actions.test.mjs: ok");
