import assert from "node:assert/strict";
import test from "node:test";
import { buildJourneyInvocation, parseJourneyArguments } from "./run-journey-performance.mjs";
import {
  clsOf, interactionsFrom, JOURNEY_PERFORMANCE_PROFILE, longTaskSummary, percentile, summariseJourney,
} from "../tests/fixtures/journey-performance.ts";

test("the runner accepts only known journeys and viewports", () => {
  assert.deepEqual(parseJourneyArguments([]), { only: null, viewports: null, renderer: "gpu", media: null });
  assert.deepEqual(parseJourneyArguments(["--only", "switch-chats,type-while-streaming", "--viewports", "phone", "--renderer", "software", "--media", "reduced-transparency"]),
    { only: ["switch-chats", "type-while-streaming"], viewports: ["phone"], renderer: "software", media: "reduced-transparency" });
  assert.throws(() => parseJourneyArguments(["--media", "dark"]), /Usage/);
  assert.throws(() => parseJourneyArguments(["--renderer", "metal"]), /Usage/);
  assert.throws(() => parseJourneyArguments(["--only", "made-up"]), /comma-separated subset/);
  assert.throws(() => parseJourneyArguments(["--viewports", "tablet"]), /comma-separated subset/);
  assert.throws(() => parseJourneyArguments(["--only"]), /comma-separated subset/);
  assert.throws(() => parseJourneyArguments(["--only", "switch-chats", "--only", "switch-chats"]), /Usage/);
  assert.throws(() => parseJourneyArguments(["--trials", "3"]), /Usage/);
});

test("the runner's journey list matches the profile", () => {
  const all = JOURNEY_PERFORMANCE_PROFILE.journeys.join(",");
  assert.deepEqual(parseJourneyArguments(["--only", all]).only, [...JOURNEY_PERFORMANCE_PROFILE.journeys]);
  assert.deepEqual(parseJourneyArguments(["--viewports", "desktop,phone"]).viewports,
    Object.keys(JOURNEY_PERFORMANCE_PROFILE.viewports));
});

test("the invocation is isolated and carries only the gate's own flags", () => {
  const invocation = buildJourneyInvocation({
    sourceEnv: { PATH: "/bin", HOME: "/home/me", GITHUB_TOKEN: "secret", NODE_OPTIONS: "--inspect" },
    stateRoot: "/state", artifactRoot: "/artifacts", only: ["switch-chats"], viewports: null,
  });
  assert.equal(invocation.env.GITHUB_TOKEN, undefined);
  assert.equal(invocation.env.NODE_OPTIONS, undefined);
  assert.equal(invocation.env.CAVE_JOURNEY_PERFORMANCE, "1");
  assert.equal(invocation.env.CAVE_JOURNEY_STATE_ROOT, "/state");
  assert.equal(invocation.env.CAVE_JOURNEY_ONLY, "switch-chats");
  assert.equal(invocation.env.CAVE_JOURNEY_VIEWPORTS, undefined);
  assert.equal(invocation.env.CAVE_JOURNEY_RENDERER, "gpu");
  assert.equal(invocation.env.CAVE_JOURNEY_MEDIA, undefined);
  assert.ok(invocation.args.includes("tests/journey-performance.spec.ts"));
  assert.ok(invocation.args.includes("--retries=0"));
});

test("percentile is nearest-rank", () => {
  assert.equal(percentile([], 95), null);
  assert.equal(percentile([5], 95), 5);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 75), 8);
});

test("an interaction's latency is its slowest event, and events without an interaction are ignored", () => {
  const event = (interactionId, name, start, duration) => ({ name, interactionId, start, duration, inputDelay: 1, processing: 2, presentation: 3, target: "textarea" });
  const interactions = interactionsFrom([
    event(1, "pointerdown", 10, 40), event(1, "click", 12, 72), event(1, "pointerup", 11, 24),
    event(0, "pointermove", 5, 200), event(2, "keydown", 100, 120),
  ]);
  assert.deepEqual(interactions.map((entry) => [entry.id, entry.name, entry.durationMs]), [[1, "click", 72], [2, "keydown", 120]]);
});

test("long tasks and layout shift are counted inside the journey window only", () => {
  const tasks = [{ start: 0, duration: 80 }, { start: 100, duration: 60 }, { start: 150, duration: 120 }, { start: 400, duration: 90 }];
  assert.deepEqual(longTaskSummary(tasks, 90, 300), { count: 2, totalBlockingMs: 80, longestMs: 120 });
  const shifts = [{ start: 10, value: 0.5, hadRecentInput: false }, { start: 120, value: 0.05, hadRecentInput: false },
    { start: 130, value: 0.3, hadRecentInput: true }, { start: 140, value: 0.02, hadRecentInput: false }];
  assert.equal(clsOf(shifts, 100, 200), 0.07);
});

function trial(index, overrides = {}) {
  return {
    index, complete: true, journeyMs: 1_000 + index, intervals: { switch: 100 + index }, steps: 3,
    interactions: [{ id: 1, name: "click", durationMs: 40 + index * 10, inputDelayMs: 0, processingMs: 0, presentationMs: 0, target: "button" }],
    longTasks: { count: 1, totalBlockingMs: index, longestMs: 50 + index }, cls: 0, ...overrides,
  };
}

test("a complete run summarises without failures", () => {
  const trials = Array.from({ length: JOURNEY_PERFORMANCE_PROFILE.trials }, (_, index) => trial(index));
  const summary = summariseJourney("switch-chats", "desktop", trials);
  assert.deepEqual(summary.failures, []);
  assert.equal(summary.steps, 3);
  assert.equal(summary.inpP95Ms, 130);
  assert.equal(summary.worstInteractionMs, 130);
  assert.equal(summary.intervalsP95Ms.switch, 109);
  assert.equal(summary.longestTaskMs, 59);
  assert.equal(summary.apiRequestsP50, null);
  const counted = summariseJourney("switch-chats", "desktop", trials.map((entry, index) => ({ ...entry, apiRequests: index })));
  assert.equal(counted.apiRequestsP50, 4);
});

test("missing, incomplete and inconsistent trials fail the summary", () => {
  assert.match(summariseJourney("switch-chats", "phone", [trial(0)]).failures.join(), /Expected 10 trials/);
  const trials = Array.from({ length: JOURNEY_PERFORMANCE_PROFILE.trials }, (_, index) =>
    trial(index, index === 3 ? { complete: false, error: "Timeout" } : index === 4 ? { steps: 5 } : {}));
  const failures = summariseJourney("switch-chats", "phone", trials).failures.join(" | ");
  assert.match(failures, /1 incomplete trial/);
  assert.match(failures, /Step count varied across trials: 3, 5/);
});
