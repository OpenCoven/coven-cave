import type { Turn } from "./chat-turn-state.ts";

export const PLAN_REQUEST = "Draft a step-by-step plan for the request below. Identify any open questions and how to verify the result. Stop after presenting the plan.";

export type ChatPlan = { text: string } | { steps: { label: string; status: string }[] };
type PlanTurn = Pick<Turn, "role" | "text" | "pending" | "error" | "tools" | "lifecycle">;

function toolPlan(input: string): ChatPlan | null {
  try {
    const data = JSON.parse(input);
    const items = data?.plan ?? data?.todos;
    if (!Array.isArray(items)) return null;
    const steps = items.flatMap(item => {
      const label = item?.step ?? item?.content;
      if (typeof label !== "string" || !label.trim()) return [];
      const status = item.status === "completed" ? "Complete" : item.status === "in_progress" ? "In progress" : item.status === "pending" ? "Pending" : "";
      return [{ label: label.trim(), status }];
    });
    return steps.length ? { steps } : null;
  } catch {
    return null;
  }
}

/** Project the latest published plan from this conversation branch, including restored turns. */
export function latestChatPlan(turns: readonly PlanTurn[]): ChatPlan | null {
  let requested = false;
  let latest: ChatPlan | null = null;
  for (const turn of turns) {
    if (turn.role === "user") {
      requested = turn.text.startsWith(PLAN_REQUEST);
      continue;
    }
    if (turn.role !== "assistant" || turn.error || turn.lifecycle === "cancelled" || turn.lifecycle === "failed") continue;
    for (const tool of turn.tools ?? []) {
      if (tool.status !== "ok" || !tool.input || !/(?:^|[.:/])(?:update_plan|todowrite)$/i.test(tool.name)) continue;
      latest = toolPlan(tool.input) ?? latest;
    }
    if (turn.pending || !turn.text.trim()) continue;
    const tagged = turn.text.match(/^\s*<proposed_plan>\s*([\s\S]+?)\s*<\/proposed_plan>\s*$/i);
    // Ignore examples inside fenced code when looking for a plan heading. Keep offsets into the original Markdown.
    const visible = turn.text.replace(/^(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, block => block.replace(/[^\n]/g, " "));
    const heading = /^(?:#{1,6}\s+|\*\*)?(?:(?:implementation|proposed|action|execution|step-by-step)\s+)?plan(?:\*\*)?(?:\s+for\s+[^\n]+)?[ \t]*:?[ \t]*$/im.exec(visible);
    const body = heading ? turn.text.slice(heading.index + heading[0].length).trim() : turn.text.trim();
    if (tagged) latest = { text: tagged[1].trim() };
    else if (body && (heading || (requested && /^\s*(?:[-*+]|\d+[.)]|#{1,6})[ \t]+\S/m.test(visible)))) latest = { text: body };
    requested = false;
  }
  return latest;
}
