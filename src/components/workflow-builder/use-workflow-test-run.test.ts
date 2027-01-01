import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { emptyFlow, type FlowDoc } from "@/lib/flow/flow-doc";
import type { FlowRunRecord } from "@/lib/flows";
import { useWorkflowTestRun } from "./use-workflow-test-run";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const AT = "2026-12-07T10:00:00.000Z";
const doc: FlowDoc = {
  ...emptyFlow("flow-1", "Digest", AT),
  nodes: [
    { id: "begin", type: "trigger.manual", name: "Begin", position: { x: 0, y: 0 }, params: {} },
    { id: "write", type: "familiar", name: "Write", position: { x: 200, y: 0 }, params: {} },
  ],
  edges: [{ id: "e", source: "begin", sourceHandle: "main", target: "write", targetHandle: "in" }],
};
const running: FlowRunRecord = { id: "run-1", flowId: "flow-1", status: "running", startedAt: AT, steps: [], source: "cave", sessionId: "s-1" };

const answer = { start: vi.fn<() => Promise<Response>>(), runs: [] as FlowRunRecord[], transcript: "", offline: false };
const request = vi.fn(async (url: string, _init?: RequestInit) => {
  if (url === "/api/flows/run") return answer.start();
  if (answer.offline) throw new TypeError("offline");
  return Response.json(url.startsWith("/api/flows/runs") ? { runs: answer.runs } : { transcript: answer.transcript });
});

let renderer: ReactTestRenderer;
let hook: ReturnType<typeof useWorkflowTestRun>;
function Probe() {
  hook = useWorkflowTestRun(doc);
  return null;
}
const start = () => act(async () => { await hook.start(); });
const poll = () => act(async () => { await vi.advanceTimersByTimeAsync(2500); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", request);
  request.mockClear();
  answer.start.mockImplementation(async () => Response.json({ ok: true, run: running }));
  Object.assign(answer, { runs: [running], transcript: "", offline: false });
  act(() => { renderer = create(createElement(Probe)); });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a test runs the draft on screen and follows each step until it finishes", async () => {
  await start();
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({ id: "flow-1", flowSnapshot: doc });
  expect(hook.state).toMatchObject({ phase: "running", runId: "run-1", markersFound: false });

  answer.transcript = "@@step-start begin\n@@step-done begin\n@@step-start write\nDrafting";
  await poll();
  expect(hook.state).toMatchObject({ phase: "running", steps: [{ id: "begin", status: "succeeded" }, { id: "write", status: "active" }] });

  answer.runs = [{ ...running, status: "succeeded", finishedAt: AT, summary: "Sent." }];
  answer.transcript += "\n@@step-done write";
  await poll();
  expect(hook.state).toMatchObject({ phase: "finished", status: "succeeded", summary: "Sent.", steps: [{}, { status: "succeeded" }] });
  expect(vi.getTimerCount()).toBe(0);
});

test.each([
  ["Coven is not running", () => Promise.resolve(Response.json({ ok: false, unavailable: true }, { status: 503 })), true, "Start Coven, then test again."],
  ["the workflow is refused", () => Promise.resolve(Response.json({ ok: false, error: "Add a trigger." }, { status: 400 })), false, "Add a trigger."],
  ["the answer is not JSON", () => Promise.resolve(new Response("<html>", { status: 500 })), false, "(HTTP 500)"],
  ["the connection is lost", () => Promise.reject(new TypeError("offline")), true, "Check your connection"],
])("when %s, the test says so and follows nothing", async (_name, reply, unavailable, message) => {
  answer.start.mockImplementation(reply);
  await start();
  expect(hook.state).toEqual({ phase: "refused", unavailable, message: expect.stringContaining(message) });
  expect(request).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

test("a dropped connection mid-run keeps what is known and tries again", async () => {
  answer.transcript = "@@step-start begin";
  await start();
  answer.offline = true;
  await poll();
  expect(hook.state).toMatchObject({ phase: "running", steps: [{ status: "active" }, { status: "pending" }] });
  Object.assign(answer, { offline: false, runs: [{ ...running, status: "failed" }] });
  await poll();
  expect(hook.state).toMatchObject({ phase: "finished", status: "failed" });
});

test("closing the run log, or the page, stops following", async () => {
  await start();
  act(() => hook.reset());
  expect(hook.state).toEqual({ phase: "idle" });
  expect(vi.getTimerCount()).toBe(0);

  await start();
  expect(vi.getTimerCount()).toBe(1);
  act(() => renderer.unmount());
  expect(vi.getTimerCount()).toBe(0);
});
