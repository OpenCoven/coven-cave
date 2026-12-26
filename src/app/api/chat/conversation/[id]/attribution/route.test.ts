import { expect, it, vi } from "vitest";
import { MOBILE_ACCESS_HEADER } from "@/proxy-helpers";
import { GET, PATCH, POST, PUT } from "./route";

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  send: vi.fn(async () => "delivered"),
  state: vi.fn(async () => ({ sessionFamiliar: { chat: "nova" } })),
}));
vi.mock("@/lib/cave-config", () => ({ loadState: mocks.state, loadConfig: async () => ({}) }));
vi.mock("@/lib/cave-conversations", () => ({
  saveConversation: mocks.save,
  withConversationLock: (_id: string, operation: () => unknown) => operation(),
  isSafeConversationSessionId: (id: string) => id === "chat",
  loadConversation: async () => ({ sessionId: "chat", familiarId: "nova",
    turns: [{ id: "reply", role: "assistant", text: "nine", replyLaunchId: "session" }] }),
}));
vi.mock("@/lib/coven-daemon", () => ({ daemonTargetForConfig: () => ({ mode: "local" }) }));
vi.mock("@/lib/server/reply-attribution", () => ({
  sourceForLaunch: async () => ({ sessionId: "session", eventId: "event" }),
  checkReply: async () => ({ speaker: "nova", label: "direct_quotation", citation: "a".repeat(64), canContinue: true }),
  continueReply: mocks.send,
}));

it("requires a fresh local decision for each mobile prompt and consumes it once", async () => {
  const context = { params: Promise.resolve({ id: "chat" }) };
  const citation = "a".repeat(64);
  function request(mobile: boolean, body?: object) {
    const headers = new Headers({ host: "localhost", "content-type": "application/json" });
    if (mobile) headers.set(MOBILE_ACCESS_HEADER, "1");
    return new Request("http://localhost/api/chat/conversation/chat/attribution?turnId=reply", {
      headers, method: body ? "POST" : "GET", body: body && JSON.stringify(body),
    });
  }
  expect((await PATCH(request(true, { citation, prompt: "next" }), context)).status).toBe(202);
  expect((await POST(request(true, { citation, prompt: "next" }), context)).status).toBe(403);
  expect((await PATCH(request(false, { citation, prompt: "different" }), context)).status).toBe(409);
  expect(mocks.send).not.toHaveBeenCalled();
  expect((await (await GET(request(true), context)).json()).pending).toBeUndefined();
  const { pending } = await (await GET(request(false), context)).json();
  expect(pending.prompt).toBe("next");
  const approval = { citation, requestId: pending.id, decision: "approve" };
  expect((await POST(request(true, approval), context)).status).toBe(403);
  expect((await POST(request(false, { ...approval, prompt: "replacement" }), context)).status).toBe(400);
  expect(mocks.send).not.toHaveBeenCalled();
  const statuses = await Promise.all([1, 2].map(async () => (await POST(request(false, approval), context)).status));
  expect(statuses.sort()).toEqual([200, 409]);
  expect(mocks.send).toHaveBeenCalledExactlyOnceWith(expect.any(Function), expect.any(Object), "nine", "nova", citation, "next");
  await PATCH(request(true, { citation, prompt: "again" }), context);
  expect((await POST(request(false, approval), context)).status).toBe(409);
  const next = await (await GET(request(false), context)).json();
  const decline = { ...approval, requestId: next.pending.id, decision: "decline" };
  expect(await (await POST(request(false, decline), context)).json()).toEqual({ delivery: "declined" });
  expect(mocks.send).toHaveBeenCalledTimes(1);
});

it("only accepts a desktop retention choice for an owned chat", async () => {
  const context = { params: Promise.resolve({ id: "chat" }) };
  const url = "http://localhost/api/chat/conversation/chat/attribution";
  function write(enabled: unknown, mobile = false) {
    const headers = new Headers({ host: "localhost", "content-type": "application/json" });
    if (mobile) headers.set(MOBILE_ACCESS_HEADER, "1");
    return PUT(new Request(url, { method: "PUT", headers, body: JSON.stringify({ enabled }) }), context);
  }
  expect(await (await GET(new Request(url, { headers: { host: "localhost" } }), context)).json()).toEqual({ enabled: false });
  expect((await write(true, true)).status).toBe(403);
  expect((await write("true")).status).toBe(400);
  mocks.state.mockResolvedValueOnce({ sessionFamiliar: { chat: "" } });
  expect((await write(true)).status).toBe(404);
  expect(mocks.save).not.toHaveBeenCalled();
  expect(await (await write(true)).json()).toEqual({ enabled: true });
  expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
    replyRetention: { sessionId: "chat", familiarId: "nova" },
  }));
  expect(await (await write(false)).json()).toEqual({ enabled: false });
  expect(mocks.save.mock.calls.at(-1)?.[0]).not.toHaveProperty("replyRetention");
});
