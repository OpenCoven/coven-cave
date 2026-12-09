import assert from "node:assert/strict";
import test from "node:test";
import type { Card } from "./cave-board-types.ts";
import { captureBoardReplay, projectReplaySteps, replayEvents, replayFrame, replayMatchesProject } from "./chart-room-replay.ts";

const at = "2026-12-01T00:00:00.000Z";
const epoch = () => "test-epoch";
const card = (id: string, projectId: string, title: string) => ({ id, projectId, title, status: "backlog" }) as Card;

test("equal timestamps and retries preserve revision order and exact prior state", () => {
  const one = card("a", "p", "First");
  const two = { ...one, title: "Second" };
  const initial = captureBoardReplay(undefined, [], [one], at, epoch);
  const changed = captureBoardReplay(initial, [one], [two], at, epoch);
  const retried = captureBoardReplay(changed, [two], [two], at, epoch);
  const stream = JSON.parse(JSON.stringify(retried.projects[0]));
  assert.deepEqual(stream.changes.map((r: { sequence: number }) => r.sequence), [1, 2]);
  assert.deepEqual(replayFrame(stream, 0), []);
  assert.equal(replayFrame(stream, 2)[0].title, "Second");
  assert.equal(replayFrame(stream, 1)[0].title, "First");
  assert.throws(() => replayFrame(stream, 3), RangeError);
});

test("transfers and deletions retire historical data in the affected scope", () => {
  const one = card("a", "p", "Restricted title");
  const two = card("b", "p", "Remaining");
  const initial = captureBoardReplay(undefined, [], [one, two], at, epoch);
  const moved = { ...one, projectId: "q" };
  const next = captureBoardReplay(initial, [one, two], [moved, two], at, () => "next");
  const oldProject = next.projects.find(stream => stream.projectId === "p")!;
  assert.equal(oldProject.epoch, "next");
  assert.ok(!JSON.stringify(oldProject).includes("Restricted title"));
  const deleted = captureBoardReplay(next, [moved, two], [two], at, epoch);
  assert.ok(!JSON.stringify(deleted).includes("Restricted title"));
});

test("retention advances the baseline without changing the reconstructed result", () => {
  let task = card("a", "p", "0");
  let history = captureBoardReplay(undefined, [], [task], at, epoch);
  for (let index = 1; index <= 140; index++) {
    const next = { ...task, title: String(index) };
    history = captureBoardReplay(history, [task], [next], at, epoch);
    task = next;
  }
  const stream = history.projects[0];
  assert.equal(stream.changes.length, 128);
  assert.equal(replayFrame(stream, 141)[0].title, "140");
  assert.throws(() => replayFrame(stream, 0), RangeError);
});

test("dependency transitions name the blocker and keep evidence separate from its resolution", () => {
  const base = projectReplaySteps([card("a", "p", "Submit brief")])[0];
  const dep = { id: "approval", kind: "human" as const, state: "unresolved" as const,
    taskId: null, primary: true, label: "Approve funding", evidence: null };
  const before = { ...base, dependencies: [dep] };
  assert.deepEqual(replayEvents(undefined, { ...before, requiresApproval: true }), [
    { kind: "Task", text: "Added task" },
    { kind: "Approval", text: "Created with approval required" },
    { kind: "Dependency", text: "Created with human dependency “Approve funding” (unresolved)" },
  ]);
  const gated = { ...before, needsHuman: true, requiresApproval: true };
  assert.deepEqual(replayEvents(gated, { ...gated, needsHuman: false }), [
    { kind: "Status", text: "Human attention flag cleared" },
  ]);
  const after = { ...base, dependencies: [{ ...dep, state: "resolved" as const, evidence: "Review receipt 17" }] };
  assert.deepEqual(replayEvents(before, after), [
    { kind: "Dependency", text: "“Approve funding”: unresolved → resolved" },
    { kind: "Evidence", text: "“Approve funding”: Review receipt 17" },
  ]);
  assert.deepEqual(replayEvents(after, base), [{ kind: "Dependency", text: "Removed human dependency “Approve funding”" }]);
});

test("missing revisions prevent reconstruction beyond the gap", () => {
  const [step] = projectReplaySteps([card("a", "p", "Prepare brief")]);
  const revision = (sequence: number) => ({ sequence, at, steps: [step] });
  const stream = { projectId: "p", epoch: epoch(), baseline: revision(4), changes: [revision(5), revision(7)] };
  assert.deepEqual(replayFrame(stream, 5), [step]);
  assert.throws(() => replayFrame(stream, 6), /Gap/);
  assert.throws(() => replayFrame(stream, 7), /Gap/);
});

test("scope validation covers prior revisions even when the final task is in scope", () => {
  const [local] = projectReplaySteps([card("a", "p", "Local brief")]);
  const baseline = { sequence: 0, at, steps: [local] };
  const revision = { sequence: 1, at, steps: [{ ...local, projectId: "q" }] };
  const restored = { sequence: 2, at, steps: [local] };
  const stream = { projectId: "p", epoch: epoch(), baseline, changes: [revision, restored] };
  assert.equal(replayMatchesProject(stream, "p"), false);
  assert.equal(replayMatchesProject({ ...stream, changes: [restored] }, "p"), true);
});

test("unusable recording coordinates fail validation before a frame is displayed", () => {
  const baseline = { sequence: 4, at, steps: [] };
  const stream = { projectId: "p", epoch: epoch(), baseline, changes: [] };
  for (const sequence of [-1, 1.5, NaN, Infinity]) {
    assert.equal(replayMatchesProject({ ...stream, baseline: { ...baseline, sequence } }, "p"), false);
  }
  assert.equal(replayMatchesProject({ ...stream, changes: [{ ...baseline, at: "missing" }] }, "p"), false);
  assert.equal(replayMatchesProject({ ...stream, epoch: "" }, "p"), false);
});

test("repairing a partial dependency list preserves the recorded link and prior frame", () => {
  const parent = card("parent", "p", "Review proposal");
  const task = card("child", "p", "Submit proposal");
  const dependency = {
    id: "review", kind: "task", label: "Review proposal", taskId: parent.id,
    state: "unresolved", origin: "human", createdAt: at,
  } as const;
  const partial = { ...task, dependencies: [null, dependency] as unknown as Card["dependencies"] };
  const repaired = { ...task, dependencies: [dependency] };
  const initial = captureBoardReplay(undefined, [], [parent, partial], at, epoch);
  const history = captureBoardReplay(initial, [parent, partial], [parent, repaired], at, epoch);
  const stream = JSON.parse(JSON.stringify(history.projects[0]));
  const readChild = (sequence: number) => replayFrame(stream, sequence).find(step => step.id === task.id)!;
  const before = readChild(1);
  const after = readChild(2);
  assert.equal(before.incompleteDependencies, true);
  assert.equal(after.incompleteDependencies, undefined);
  assert.deepEqual(before.dependencies.map(link => link.taskId), [parent.id]);
  assert.deepEqual(after.dependencies, before.dependencies);
  assert.deepEqual(replayEvents(before, after), [{ kind: "Dependency", text: "Dependency records are readable again" }]);
  assert.deepEqual(readChild(1), before);
});

test("replay verifies claim provenance and prepared handoff fields when present", () => {
  const step = projectReplaySteps([card("a", "p", "Review")])[0];
  const claim = { id: "review", subject: "Application", revision: "first", state: "verified", source: "Register", observer: "Reviewer", observedAt: at };
  const handoff = { id: "next", state: "prepared", sender: "Planner", recipient: "Reviewer", instruction: "Review the record", preparedAt: at };
  function admits(fields: Record<string, unknown>) {
    const baseline = { at, sequence: 0, steps: [{ ...step, ...fields }] };
    return replayMatchesProject({ projectId: "p", epoch: epoch(), baseline, changes: [] }, "p");
  }
  assert.equal(admits({}), true);
  assert.equal(admits({ claims: [claim], handoff }), true);
  const unsourced = { ...claim, state: "claimed", source: "", operatorVerifiedWithoutSource: true };
  assert.equal(admits({ claims: [unsourced] }), true);
  for (const fields of [
    { claims: [{ ...claim, operatorVerifiedWithoutSource: "true" }] },
    { claims: [{ ...unsourced, state: "verified" }] },
    { claims: [null] }, { claims: [{}] }, { claims: [{ ...claim, source: "" }] },
    { claims: [{ ...claim, observedAt: "unknown" }] }, { claims: [{ ...claim, state: "accepted" }] },
    { handoff: { ...handoff, state: "sent" } }, { handoff: { ...handoff, recipient: {} } },
  ]) assert.equal(admits(fields), false);
});

test("the first recorded task frame exposes its existing evidence, dates and pending handoff", () => {
  const task = card("draft", "p", "Submit dossier");
  task.endDate = "2026-12-08";
  task.claims = [{ id: "receipt", revision: "first", subject: "Dossier received", state: "verified",
    source: "Register entry 7", observer: "Reviewer", observedAt: at }];
  task.handoff = { id: "review", state: "prepared", sender: "Planner", recipient: "Reviewer",
    instruction: "Check the dossier", preparedAt: at };
  const [step] = projectReplaySteps([task]);
  assert.deepEqual(replayEvents(undefined, step), [
    { kind: "Task", text: "Added task" },
    { kind: "Schedule", text: "Closes 2026-12-08" },
    { kind: "Handoff", text: "Prepared for Reviewer. Planner owns sending." },
    { kind: "Evidence", text: "“Dossier received”: verified · Register entry 7" },
  ]);
  assert.deepEqual(replayEvents(step, step), []);
});

test("instruction-only edits create seekable revisions without inventing earlier instructions", () => {
  const first = card("a", "p", "Review");
  const step = { summary: "Request a reviewer", origin: "human" as const, requiresApproval: true, updatedAt: at };
  const assigned = { ...first, nextStep: step };
  const revised = { ...assigned, nextStep: { ...step, summary: "Confirm the review date" } };
  const initial = captureBoardReplay(undefined, [], [assigned], at, epoch);
  const journal = captureBoardReplay(initial, [assigned], [revised], at, epoch);
  const earlier = replayFrame(journal.projects[0], 1)[0];
  const later = replayFrame(journal.projects[0], 2)[0];
  assert.equal(earlier.nextInstruction, step.summary);
  assert.deepEqual(replayEvents(earlier, later), [{ kind: "Next step", text: "Recorded instruction: Confirm the review date" }]);
  const legacy = { ...earlier };
  delete legacy.nextInstruction;
  assert.deepEqual(replayEvents(earlier, legacy), []);
});
