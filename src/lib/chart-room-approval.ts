import type { Card, TaskDependency } from "./cave-board-types.ts";

export function recordedGateApprovals(card: Pick<Card, "id" | "dependencies" | "orchestrationAudit">) {
  const dependencies: TaskDependency[] = Array.isArray(card.dependencies) ? card.dependencies : [];
  return dependencies.filter(dep => dep && (dep.kind === "human" || dep.kind === "credential")).map(dep => {
    const actor = typeof dep.resolvedBy === "string" ? dep.resolvedBy.trim() : "";
    const evidence = typeof dep.evidence === "string" ? dep.evidence.trim() : "";
    const at = dep.resolvedAt;
    const audit = Array.isArray(card.orchestrationAudit)
      ? card.orchestrationAudit.findLast(entry => entry?.taskId === card.id && entry.resolvedDependencyId === dep.id)
      : undefined;
    let outcome = "Approval record incomplete";
    if (dep.state === "unresolved") outcome = "Awaiting approval";
    else if (dep.state === "waived") outcome = `Waived by ${actor || "unknown actor"}`;
    else if (dep.state === "resolved" && actor && actor.toLowerCase() !== "system" && evidence && at && Number.isFinite(Date.parse(at)) &&
      audit && !audit.automated && typeof audit.actor === "string" &&
      audit.actor.trim() === actor && Number.isFinite(Date.parse(audit.at))) {
      outcome = `Approved — recorded by ${actor}, ${at}`;
    }
    return { id: dep.id, label: dep.label, outcome };
  });
}
