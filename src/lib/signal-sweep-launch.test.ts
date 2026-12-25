import { afterEach, expect, test, vi } from "vitest";
import { checkSignalSweepAccess, launchSignalSweep } from "./signal-sweep-launch";
import type { AgentsNewChatRequest } from "./agents-new-chat";
import type { ThreadSignalReviewItem } from "./thread-self-report";
import type { BackgroundChatResult } from "./background-chat";
const fixture = vi.hoisted(() => ({
  dispatch: vi.fn((_request: AgentsNewChatRequest) => ({ ok: true, destination: "workspace" })),
  source: vi.fn(async (_request: AgentsNewChatRequest) => "/repo"),
  background: vi.fn(async (_request: object): Promise<BackgroundChatResult> => ({ ok: true, sessionId: "fix-chat" })),
}));
vi.mock("./agents-new-chat", async (original) => ({ ...await original<typeof import("./agents-new-chat")>(),
  requestAgentsNewChat: fixture.dispatch, resolveSourceChatProjectRoot: fixture.source }));
vi.mock("./background-chat", () => ({ startBackgroundChat: fixture.background }));
const { SourceChatProjectMissingError } = await import("./agents-new-chat");
/** Admission that accepts the blocker, returning the receipt actions it saw. */
function admit() {
  const fetcher = vi.fn(async (_url: string, _options?: RequestInit) => Response.json({ ok: true, requestId: "receipt", accepted: ["blocker:write-boundary"] }));
  vi.stubGlobal("fetch", fetcher);
  return () => fetcher.mock.calls.map((call) => JSON.parse(call[1]!.body as string).action);
}
const item = { kind: "blocker" as const, sourceId: "write-boundary", severity: "critical" as const, title: "Synthetic blocker", detail: "Synthetic prerequisite" };
afterEach(() => { vi.unstubAllGlobals(); for (const mock of Object.values(fixture)) mock.mockClear(); });

test("failed or malformed capability checks stay unavailable", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true })));
  expect((await checkSignalSweepAccess("nova")).available).toBe(false);
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
  expect((await checkSignalSweepAccess("nova")).available).toBe(false);
});
test("a server refusal dispatches no thread", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: false, error: "Write boundary unavailable" }, { status: 409 })));
  expect((await launchSignalSweep("nova", [item], {}, () => "never")).ok).toBe(false);
  expect(fixture.dispatch).not.toHaveBeenCalled();
});
test("only newly reserved signals enter the Build prompt", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, requestId: "receipt", accepted: ["blocker:write-boundary"] })));
  const other = { ...item, sourceId: "already-requested" };
  const prompt = vi.fn((accepted: readonly ThreadSignalReviewItem[]) => accepted.map((entry) => entry.sourceId).join(","));
  const result = await launchSignalSweep("nova", [item, other], { sourceSessionId: "source" }, prompt);
  expect(result.ok).toBe(true);
  expect(prompt).toHaveBeenCalledWith([item]);
  expect(fixture.background).toHaveBeenCalledTimes(1);
  expect(fixture.background.mock.calls[0][0]).toMatchObject({ familiarId: "nova", projectRoot: "/repo", prompt: "write-boundary", permissionMode: "full" });
});
test("a fix runs in its own chat without opening Chat", async () => {
  const actions = admit();
  expect(await launchSignalSweep("nova", [item], { sourceSessionId: "source" }, () => "fix")).toMatchObject({ ok: true, sessionId: "fix-chat" });
  expect(fixture.dispatch).not.toHaveBeenCalled();
  expect(actions()).toEqual(["prepare", "commit"]);
});
test.each([
  ["without a source thread", {}],
  ["whose source thread is gone", { sourceSessionId: "deleted" }],
])("a report %s opens Chat in the current project", async (_name, request) => {
  const actions = admit();
  fixture.source.mockRejectedValueOnce(new SourceChatProjectMissingError("gone"));
  const result = await launchSignalSweep("nova", [item], request, () => "fix");
  fixture.source.mockReset().mockResolvedValue("/repo");
  expect(result).toMatchObject({ ok: true }); expect(result).not.toHaveProperty("sessionId");
  expect(fixture.background).not.toHaveBeenCalled();
  expect(fixture.dispatch.mock.calls[0][0]).toMatchObject({ familiarId: "nova", requestId: "receipt", initialPrompt: "fix", initialControls: { permissionMode: "full" } });
  expect(fixture.dispatch.mock.calls[0][0]).not.toHaveProperty("sourceSessionId");
  expect(actions()).toEqual(["prepare", "commit"]);
});
test("a source thread that can't be loaded runs nothing and can be retried", async () => {
  const actions = admit();
  fixture.source.mockRejectedValueOnce(new Error("offline"));
  expect(await launchSignalSweep("nova", [item], { sourceSessionId: "source" }, () => "fix")).toMatchObject({ ok: false, error: "Couldn’t load the source thread’s project. Try again." });
  expect(fixture.background).not.toHaveBeenCalled(); expect(fixture.dispatch).not.toHaveBeenCalled();
  expect(actions()).toEqual(["prepare", "release"]);
});
test.each([
  ["a refused fix can be requested again", false, "release"],
  ["a fix that may have started keeps its receipt", true, "commit"],
])("%s", async (_name, sent, action) => {
  const actions = admit();
  fixture.background.mockResolvedValueOnce({ ok: false, sent, error: "No access to this project." });
  expect(await launchSignalSweep("nova", [item], { sourceSessionId: "source" }, () => "fix")).toMatchObject({ ok: false, error: "No access to this project." });
  expect(actions()).toEqual(["prepare", action]);
});
test("leaving the signal before admission releases the undispatched reservation", async () => {
  const fetcher = vi.fn(async (_url: string, _options?: RequestInit) => Response.json({ ok: true, requestId: "receipt", accepted: ["blocker:write-boundary"] }));
  vi.stubGlobal("fetch", fetcher);
  const result = await launchSignalSweep("nova", [item], {}, () => "never", false, () => false);
  expect(result.ok).toBe(false); expect(fixture.dispatch).not.toHaveBeenCalled();
  expect(JSON.parse(fetcher.mock.calls[1][1]!.body as string)).toMatchObject({ action: "release", familiarId: "nova", requestId: "receipt" });
});
