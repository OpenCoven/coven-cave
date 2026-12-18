import { earliestDueFollowUp, nextClosingWindow, type ChartProposal, type ChartStep } from "./chart-room-model.ts";

const tierNames: Record<number, string> = {
  1: "Approval or human dependency", 2: "Dependency cycle", 3: "Overdue external follow-up",
  3.5: "Due external follow-up", 4: "Window closing within two days", 5: "Human attention",
  6: "Prepared handoff", 7: "Window closing in three to six days", 8: "Inactive work", 9: "Graph suggestion",
};

type Finding = {
  step: ChartStep;
  tier: number;
  time: number;
  line: string;
  reason: string;
  action: string;
  downstream: number;
  affected: ChartStep[];
};

export function leadingFinding(
  steps: readonly ChartStep[], proposals: readonly ChartProposal[],
  inactive: readonly { step: ChartStep; ageDays: number; thresholdDays: number }[],
  asOf: Date, ownerName: (id: string | null) => string,
): Finding | undefined {
  const children = new Map<string, Set<string>>();
  for (const step of steps) {
    if (step.stage === "done" || step.state === "done") continue;
    for (const edge of step.edges) {
      if (edge.state !== "unresolved") continue;
      const ids = children.get(edge.needs) ?? new Set<string>();
      ids.add(step.id);
      children.set(edge.needs, ids);
    }
  }
  const candidates: Finding[] = [];
  const add = (step: ChartStep, tier: number, time: number, line: string, reason: string, action: string) => {
    candidates.push({ step, tier, time: Number.isFinite(time) ? time : Infinity, line, reason, action, downstream: 0, affected: [] });
  };
  const today = Date.UTC(asOf.getFullYear(), asOf.getMonth(), asOf.getDate());
  const byId = new Map(steps.map(step => [step.id, step]));
  for (const step of steps) {
    if (step.stage === "done" || step.state === "done") continue;
    const updated = Date.parse(step.updatedAt);
    const human = step.external.find(dep => dep.kind === "human" && dep.state === "unresolved");
    if (step.requiresApproval || human || step.needsHuman) {
      const gate = step.requiresApproval || (human && children.get(step.id)?.size);
      add(step, gate ? 1 : 5, updated, step.title, step.requiresApproval ? "The recorded next step requires approval." :
        human ? `Unresolved human dependency: ${human.label}.` : "The task is flagged for human attention.", "Review in Board");
    }
    const wait = earliestDueFollowUp([step], asOf.getTime());
    if (wait) add(step, wait.time < asOf.getTime() ? 3 : 3.5, wait.time,
      `${step.title} · Follow up on “${wait.label}” · Due ${new Date(wait.at).toLocaleString()}`,
      "The recorded follow-up is due and the external dependency remains open.", "Inspect wait");
    if (nextClosingWindow([step], asOf)) {
      const closes = Date.parse(step.endDate + "T00:00:00Z");
      const days = (closes - today) / 86_400_000;
      add(step, days <= 2 ? 4 : 7, closes, `${step.title} · Scheduled to close ${step.endDate}`,
        `The recorded window closes in ${days} local calendar days.`, "Inspect schedule");
    }
    if (step.handoff?.state === "prepared") {
      const { sender, recipient } = step.handoff;
      add(step, 6, updated, `${step.title} · ${ownerName(sender)} needs to send the handoff to ${ownerName(recipient)}.`,
        "The sender still owns transmission.", "Inspect handoff");
    }
  }
  for (const proposal of proposals) {
    for (const id of proposal.cycleMembers ?? [proposal.stepId]) {
      const step = byId.get(id);
      if (!step || step.stage === "done" || step.state === "done") continue;
      add(step, proposal.kind === "cycle" ? 2 : 9, Date.parse(step.updatedAt), proposal.text,
        proposal.kind === "cycle" ? "Recorded dependencies form a closed loop." : "The recorded dependency graph supports this finding.",
        proposal.kind === "cycle" ? "Inspect cycle" : "Inspect step");
    }
  }
  for (const { step, ageDays, thresholdDays } of inactive) {
    add(step, 8, Date.parse(step.updatedAt), `${step.title} · ${ageDays} days since update · ${thresholdDays}-day threshold`,
      "The elapsed time meets the saved project threshold.", "Inspect inactive task");
  }
  const bestTier = candidates.reduce((tier, candidate) => Math.min(tier, candidate.tier), Infinity);
  const eligible = candidates.filter(candidate => candidate.tier === bestTier);
  let winner: Finding | undefined;
  let winnerIds = new Set<string>();
  for (const finding of eligible) {
    const seen = new Set([finding.step.id]);
    const pending = [finding.step.id];
    while (pending.length) {
      for (const id of children.get(pending.pop()!) ?? []) {
        if (seen.has(id)) continue;
        seen.add(id);
        pending.push(id);
      }
    }
    seen.delete(finding.step.id);
    finding.downstream = seen.size;
    if (!winner || finding.downstream > winner.downstream ||
        (finding.downstream === winner.downstream && (finding.time < winner.time ||
          (finding.time === winner.time && finding.step.id < winner.step.id)))) {
      winner = finding;
      winnerIds = seen;
    }
  }
  if (winner) {
    winner.affected = steps.filter(step => winnerIds.has(step.id));
    const peers = eligible.filter(candidate => candidate.step.id !== winner.step.id);
    let decision = " Only finding in this tier.";
    if (peers.length) {
      const sameImpact = peers.filter(candidate => candidate.downstream === winner.downstream);
      if (!sameImpact.length) decision = " It leads this tier because more open tasks depend on it.";
      else if (sameImpact.some(candidate => candidate.time === winner.time)) {
        decision = ` Impact and time tied. Task ID “${winner.step.id}” came first in lexical order.`;
      } else {
        decision = Number.isFinite(winner.time) && sameImpact.every(candidate => !Number.isFinite(candidate.time))
          ? " Impact tied. Only this task has a recorded ranking time."
          : " Impact tied. This task has the earliest ranking time.";
      }
    }
    winner.reason = `Tier: ${tierNames[winner.tier] ?? "Other planning finding"}. ${winner.reason}${decision}`;
  }
  return winner;
}
