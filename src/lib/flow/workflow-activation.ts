import type { FlowDoc, FlowNode } from "./flow-doc.ts";

export type SchedulePlan = { familiarId: string; prompt: string; rrule: string };
export type ActivationCommand = "activate" | "pause" | "disable";
export type WorkflowReview = {
  id: string;
  updatedAt: string;
  revision: number;
  status: "absent" | "draft" | "paused" | "active" | "disabled";
  current: boolean;
  problem?: string;
  proposal?: SchedulePlan & { cwd: string; runtime: string; model?: string; timezone: string; name: string };
  previous?: { name: string; familiarId?: string; runtime: string; rrule: string; timezone: string; prompt: string };
  health?: { nextDueAt: string | null; consecutiveFailures: number; quarantined: boolean };
  last?: { status: string; at: string } | null;
  nextSlot?: string;
  token: string;
};

const days = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
function numbers(input: string, max: number): number[] | null {
  if (input === "*") return Array.from({ length: max + 1 }, (_, i) => i);
  const result = new Set<number>();
  for (const part of input.split(",")) {
    const match = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec(part);
    if (!match) return null;
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (start > end || end > max) return null;
    for (let n = start; n <= end; n++) result.add(n);
  }
  return [...result].sort((a,b) => a-b);
}

// Coven schedules use calendar slots, never elapsed time from the save.
export function scheduleRule({ params }: FlowNode): string | null {
  if (params.mode === "interval") {
    const minutes = Number(params.everyMinutes);
    if (!Number.isInteger(minutes) || minutes < 60 || minutes % 60 || 1440 % minutes) return null;
    const hours = Array.from({ length: 1440 / minutes }, (_, i) => i * minutes / 60);
    return "FREQ=DAILY;BYHOUR=" + hours.join(",");
  }
  if (params.mode !== "cron" || typeof params.cron !== "string") return null;
  const fields = params.cron.trim().split(/\s+/);
  if (fields.length !== 5 || fields[0] !== "0" || fields[2] !== "*" || fields[3] !== "*") return null;
  const hours = numbers(fields[1], 23);
  const weekdays = numbers(fields[4], 7);
  if (!hours || !weekdays) return null;
  const selected = [...new Set(weekdays.map(day => days[day % 7]))];
  return (selected.length === 7 ? "FREQ=DAILY" : "FREQ=WEEKLY;BYDAY=" + selected.join(",")) + ";BYHOUR=" + hours.join(",");
}

export function schedulePlan(doc: FlowDoc): SchedulePlan | string {
  if (doc.nodes.some(node => node.type === "trigger.webhook")) return "Coven Automations cannot receive this webhook. Use Test with sample input. No endpoint will be published.";
  if (new TextEncoder().encode(doc.name.trim()).length > 160) return "Shorten the workflow name to 160 bytes or fewer and save again.";
  if (doc.schema !== 1 || doc.active || doc.published || doc.executionData?.redactProduction) return "Create an unpublished copy without production redaction before scheduling.";
  const nodes = doc.nodes.filter(node => node.type !== "sticky");
  const schedule = nodes.find(node => node.type === "trigger.schedule");
  const step = nodes.find(node => node.type === "familiar");
  const edge = doc.edges[0];
  if (nodes.length !== 2 || !schedule || !step || !schedule.id || !step.id || schedule.id === step.id ||
      doc.edges.length !== 1 || edge.source !== schedule.id || edge.sourceHandle !== "main" ||
      edge.target !== step.id || edge.targetHandle !== "in" ||
      nodes.some(node => node.disabled || node.settings || node.pinnedData || !node.params ||
        node.requiredParams?.some(key => !String(node.params[key] ?? "").trim()))) {
    return "Connect one schedule directly to one enabled familiar step. Additional steps, pins and custom execution settings require Test.";
  }
  const rrule = scheduleRule(schedule);
  if (!rrule) return "Choose whole-hour intervals that divide a day, or use a whole-hour cron such as 0 9 * * 1-5.";
  const { familiar, prompt } = step.params;
  if (typeof familiar !== "string" || !familiar.trim()) return "Choose a familiar on the step and save again.";
  if (typeof prompt !== "string" || !prompt.trim() || prompt.includes("{{")) return "Enter a self-contained prompt without input expressions and save again.";
  return { familiarId: familiar, prompt, rrule };
}
