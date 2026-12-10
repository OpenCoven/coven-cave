// Core-journey responsiveness (#6868). Six journeys a person takes through
// Cave, each run on a production build at a desktop and a phone viewport. A
// trial records what the journey cost the person after the page loaded:
// interaction latency (Event Timing, the measure INP is built on), long main-
// thread tasks, layout shift, and how many deliberate steps it took.
//
// Event Timing and Long Tasks are Chromium APIs. WebKit has neither, so the
// gate runs Chromium; WebKit is a separate, wall-clock-only question.

export const JOURNEY_PERFORMANCE_PROFILE = Object.freeze({
  trials: 10,
  viewports: Object.freeze({
    desktop: Object.freeze({ width: 1440, height: 900, isMobile: false, hasTouch: false, deviceScaleFactor: 1 }),
    phone: Object.freeze({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }),
  }),
  journeys: Object.freeze([
    "launch-to-first-message",
    "type-while-streaming",
    "switch-chats",
    "project-chat-from-projects",
    "recover-failed-turn",
    "palette-to-settings-and-back",
  ] as const),
  /** Event Timing reports events at or above this duration (the API's floor is 16 ms). */
  eventDurationThresholdMs: 16,
  /** A long task is one of 50 ms or more; blocking time is the part past 50 ms. */
  longTaskMs: 50,
});

export type JourneyName = typeof JOURNEY_PERFORMANCE_PROFILE.journeys[number];
export type ViewportName = keyof typeof JOURNEY_PERFORMANCE_PROFILE.viewports;

export type EventEntry = { name: string; interactionId: number; start: number; duration: number; inputDelay: number; processing: number; presentation: number; target: string };
export type LongTaskEntry = { start: number; duration: number };
export type ShiftEntry = { start: number; value: number; hadRecentInput: boolean; sources?: string[] };

export type JourneyTrial = {
  index: number;
  complete: boolean;
  error?: string;
  /** Wall time from the journey's first step to its finish condition. */
  journeyMs: number;
  /** Journey 1 only: navigation start to an editable Chat composer. */
  timeToUsableMs?: number;
  /** Named intervals inside a journey (for example each chat switch). */
  intervals: Record<string, number>;
  steps: number;
  interactions: Array<{ id: number; name: string; durationMs: number; inputDelayMs: number; processingMs: number; presentationMs: number; target: string }>;
  longTasks: { count: number; totalBlockingMs: number; longestMs: number };
  cls: number;
  /** API requests the page made inside the journey window (scripted sends are answered in the page and not counted). */
  apiRequests?: number;
  apiRequestPaths?: string[];
  /** API requests made inside each named interval. */
  intervalRequests?: Record<string, number>;
  /** Layout shifts of 0.01 or more inside the journey window, with the elements that moved. */
  shifts?: Array<{ atMs: number; value: number; sources: string[] }>;
};

/** Nearest-rank percentile; null for an empty list. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1];
}

/**
 * One interaction is every event that shares an interactionId (pointerdown,
 * pointerup, click; keydown, keyup). Its latency is the longest of them, as
 * INP defines it.
 */
export function interactionsFrom(events: EventEntry[]) {
  const byId = new Map<number, EventEntry>();
  for (const entry of events) {
    if (!entry.interactionId) continue;
    const prior = byId.get(entry.interactionId);
    if (!prior || entry.duration > prior.duration) byId.set(entry.interactionId, entry);
  }
  return [...byId.values()].sort((a, b) => a.start - b.start).map((entry) => ({
    id: entry.interactionId, name: entry.name, durationMs: entry.duration,
    inputDelayMs: entry.inputDelay, processingMs: entry.processing, presentationMs: entry.presentation,
    target: entry.target,
  }));
}

export function longTaskSummary(tasks: LongTaskEntry[], from: number, to: number) {
  const inside = tasks.filter((task) => task.start + task.duration > from && task.start < to);
  return {
    count: inside.length,
    totalBlockingMs: Math.round(inside.reduce((sum, task) => sum + Math.max(0, task.duration - JOURNEY_PERFORMANCE_PROFILE.longTaskMs), 0)),
    longestMs: Math.round(Math.max(0, ...inside.map((task) => task.duration))),
  };
}

/** Layout shift not caused by the person's own input, inside the window. */
export function clsOf(shifts: ShiftEntry[], from: number, to: number) {
  const total = shifts
    .filter((shift) => !shift.hadRecentInput && shift.start >= from && shift.start <= to)
    .reduce((sum, shift) => sum + shift.value, 0);
  return Math.round(total * 10_000) / 10_000;
}

export type JourneySummary = {
  journey: JourneyName;
  viewport: ViewportName;
  trials: number;
  completeTrials: number;
  interactionCount: number;
  inpP75Ms: number | null;
  inpP95Ms: number | null;
  worstInteractionMs: number | null;
  worstInteractionTarget: string | null;
  journeyP50Ms: number | null;
  journeyP95Ms: number | null;
  timeToUsableP50Ms: number | null;
  timeToUsableP95Ms: number | null;
  intervalsP95Ms: Record<string, number | null>;
  longTaskCountP95: number | null;
  totalBlockingP95Ms: number | null;
  longestTaskMs: number | null;
  clsP95: number | null;
  apiRequestsP50: number | null;
  steps: number | null;
  failures: string[];
};

/**
 * Summarise a journey's trials. INP percentiles pool every interaction from
 * every complete trial: a journey is many interactions, and the person feels
 * each one. Per-trial figures (blocking time, CLS) take the p95 across trials.
 */
export function summariseJourney(journey: JourneyName, viewport: ViewportName, trials: JourneyTrial[]): JourneySummary {
  const failures: string[] = [];
  const complete = trials.filter((trial) => trial.complete && !trial.error);
  if (trials.length !== JOURNEY_PERFORMANCE_PROFILE.trials) failures.push(`Expected ${JOURNEY_PERFORMANCE_PROFILE.trials} trials, got ${trials.length}`);
  if (complete.length !== trials.length) failures.push(`${trials.length - complete.length} incomplete trial(s)`);
  const stepCounts = new Set(complete.map((trial) => trial.steps));
  if (stepCounts.size > 1) failures.push(`Step count varied across trials: ${[...stepCounts].join(", ")}`);
  const interactions = complete.flatMap((trial) => trial.interactions);
  const worst = interactions.reduce<JourneyTrial["interactions"][number] | null>(
    (max, entry) => (!max || entry.durationMs > max.durationMs ? entry : max), null);
  const intervalNames = [...new Set(complete.flatMap((trial) => Object.keys(trial.intervals)))];
  const usable = complete.map((trial) => trial.timeToUsableMs).filter((value): value is number => typeof value === "number");
  return {
    journey, viewport, trials: trials.length, completeTrials: complete.length,
    interactionCount: interactions.length,
    inpP75Ms: percentile(interactions.map((entry) => entry.durationMs), 75),
    inpP95Ms: percentile(interactions.map((entry) => entry.durationMs), 95),
    worstInteractionMs: worst?.durationMs ?? null,
    worstInteractionTarget: worst ? `${worst.name} ${worst.target}` : null,
    journeyP50Ms: round(percentile(complete.map((trial) => trial.journeyMs), 50)),
    journeyP95Ms: round(percentile(complete.map((trial) => trial.journeyMs), 95)),
    timeToUsableP50Ms: round(percentile(usable, 50)),
    timeToUsableP95Ms: round(percentile(usable, 95)),
    intervalsP95Ms: Object.fromEntries(intervalNames.map((name) => [name,
      round(percentile(complete.map((trial) => trial.intervals[name]).filter((value) => typeof value === "number"), 95))])),
    longTaskCountP95: percentile(complete.map((trial) => trial.longTasks.count), 95),
    totalBlockingP95Ms: percentile(complete.map((trial) => trial.longTasks.totalBlockingMs), 95),
    longestTaskMs: complete.length ? Math.max(...complete.map((trial) => trial.longTasks.longestMs)) : null,
    clsP95: percentile(complete.map((trial) => trial.cls), 95),
    apiRequestsP50: percentile(complete.map((trial) => trial.apiRequests).filter((value): value is number => typeof value === "number"), 50),
    steps: complete[0]?.steps ?? null,
    failures,
  };
}

function round(value: number | null) {
  return value === null ? null : Math.round(value);
}

/**
 * Ceilings for one journey on one viewport. INP, blocking time and CLS are
 * graded at p95; API requests at the median, so one retry does not trip it.
 * Steps are a ceiling, so a shorter journey passes and the budget is then
 * lowered to match it.
 */
export type JourneyBudget = {
  inpP95Ms: number;
  totalBlockingP95Ms: number;
  clsP95: number;
  steps: number;
  apiRequestsP50: number;
};

export type JourneyBudgetKey = `${JourneyName}/${ViewportName}`;

/**
 * Budgets for the hosted lane's renderer (software compositing on an
 * ubuntu-24.04 runner), seeded on 2026-12-10 from four Cave Performance
 * runs: 48525301557 (before the #6868 fixes) and 48535171344, 48537479841 and
 * 48540290257 (after them). Typing while streaming and the palette round trip
 * were changed by the fixes and use the worst post-fix run; the other journeys
 * use the worst of all four. Steps and API requests come from the post-fix
 * runs. Hosted runners fall into a faster and a slower class: on the slower
 * one, the palette's Settings click takes about 200 ms instead of 32 ms, and
 * typing while a reply streams shifts the layout (CLS up to 0.195 on phone).
 * The budgets cover both classes; the shift is listed as a cost on #6868.
 * Headroom: INP p95 + max(32 ms, 50%) on the 8 ms Event Timing grid;
 * blocking + max(100 ms, 100%); CLS + max(0.05, 50%); API requests + 2; steps
 * exact. Lower a budget when a journey improves; never raise one to make a run
 * pass. A local GPU run is reported, not graded: its numbers come from a
 * different renderer.
 */
export const JOURNEY_BUDGETS: Readonly<Record<"software", Readonly<Partial<Record<JourneyBudgetKey, JourneyBudget>>>>> = Object.freeze({
  software: Object.freeze({
    "launch-to-first-message/desktop": Object.freeze({ inpP95Ms: 208, totalBlockingP95Ms: 150, clsP95: 0.05, steps: 2, apiRequestsP50: 7 }), // worst of four runs
    "launch-to-first-message/phone": Object.freeze({ inpP95Ms: 192, totalBlockingP95Ms: 180, clsP95: 0.05, steps: 3, apiRequestsP50: 13 }), // worst of four runs
    "type-while-streaming/desktop": Object.freeze({ inpP95Ms: 88, totalBlockingP95Ms: 110, clsP95: 0.13, steps: 3, apiRequestsP50: 8 }), // worst post-fix run
    "type-while-streaming/phone": Object.freeze({ inpP95Ms: 88, totalBlockingP95Ms: 130, clsP95: 0.3, steps: 3, apiRequestsP50: 7 }), // worst post-fix run
    "switch-chats/desktop": Object.freeze({ inpP95Ms: 168, totalBlockingP95Ms: 160, clsP95: 0.05, steps: 3, apiRequestsP50: 10 }), // worst of four runs
    "switch-chats/phone": Object.freeze({ inpP95Ms: 168, totalBlockingP95Ms: 170, clsP95: 0.05, steps: 6, apiRequestsP50: 10 }), // worst of four runs
    "project-chat-from-projects/desktop": Object.freeze({ inpP95Ms: 192, totalBlockingP95Ms: 200, clsP95: 0.05, steps: 5, apiRequestsP50: 21 }), // worst of four runs
    "project-chat-from-projects/phone": Object.freeze({ inpP95Ms: 192, totalBlockingP95Ms: 190, clsP95: 0.05, steps: 6, apiRequestsP50: 18 }), // worst of four runs
    "recover-failed-turn/desktop": Object.freeze({ inpP95Ms: 192, totalBlockingP95Ms: 150, clsP95: 0.06, steps: 6, apiRequestsP50: 11 }), // worst of four runs
    "recover-failed-turn/phone": Object.freeze({ inpP95Ms: 192, totalBlockingP95Ms: 190, clsP95: 0.11, steps: 7, apiRequestsP50: 16 }), // worst of four runs
    "palette-to-settings-and-back/desktop": Object.freeze({ inpP95Ms: 336, totalBlockingP95Ms: 160, clsP95: 0.06, steps: 4, apiRequestsP50: 28 }), // worst post-fix run
    "palette-to-settings-and-back/phone": Object.freeze({ inpP95Ms: 136, totalBlockingP95Ms: 110, clsP95: 0.07, steps: 4, apiRequestsP50: 24 }), // worst post-fix run
  }),
});

/** Budget breaches for a summary; an absent budget or a measured null fails closed. */
export function gradeJourney(summary: JourneySummary, budget: JourneyBudget | undefined): string[] {
  if (!budget) return [`No budget for ${summary.journey}/${summary.viewport}`];
  const breaches: string[] = [];
  const checks: Array<[keyof JourneyBudget, number | null, string]> = [
    ["inpP95Ms", summary.inpP95Ms, "INP p95"],
    ["totalBlockingP95Ms", summary.totalBlockingP95Ms, "Total blocking p95"],
    ["clsP95", summary.clsP95, "CLS p95"],
    ["steps", summary.steps, "Steps"],
    ["apiRequestsP50", summary.apiRequestsP50, "API requests p50"],
  ];
  for (const [key, measured, label] of checks) {
    if (measured === null) breaches.push(`${label} was not measured`);
    else if (measured > budget[key]) breaches.push(`${label} ${measured} exceeds ${budget[key]}`);
  }
  return breaches;
}
