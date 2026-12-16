import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BACKGROUND_CHAT_SETTLED_EVENT, startBackgroundChat } from "./background-chat";

vi.mock("./first-use-execution", () => ({ firstUseAllowsExecution: async () => true, FIRST_USE_REQUIRED_MESSAGE: "Finish setup." }));
const request = { familiarId: "nova", projectRoot: "/repo", prompt: "Fix it.", permissionMode: "full" as const, origin: "chat" as const };
const stream = (...events: object[]) => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));
let settled: ReturnType<typeof vi.fn<(detail: unknown) => void>>;
beforeEach(() => {
  settled = vi.fn();
  const target = new EventTarget();
  target.addEventListener(BACKGROUND_CHAT_SETTLED_EVENT, (event) => settled((event as CustomEvent).detail));
  vi.stubGlobal("window", target);
});
afterEach(() => vi.unstubAllGlobals());

test("names the chat as soon as it exists and reports when it ends", async () => {
  let finish = () => {};
  const body = new ReadableStream({ start(controller) {
    const send = (event: object) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
    send({ kind: "session", sessionId: "fix-1" });
    finish = () => { send({ kind: "done", sessionId: "fix-1" }); controller.close(); };
  } });
  const fetcher = vi.fn(async (_url: string, _options?: RequestInit) => new Response(body));
  vi.stubGlobal("fetch", fetcher);
  expect(await startBackgroundChat(request)).toEqual({ ok: true, sessionId: "fix-1" });
  expect(settled).not.toHaveBeenCalled();
  expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string)).toMatchObject(request);
  finish();
  await vi.waitFor(() => expect(settled).toHaveBeenCalledWith({ sessionId: "fix-1", familiarId: "nova", ok: true }));
});
test("a chat that fails after it starts is reported as stopped", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => stream({ kind: "session", sessionId: "fix-1" }, { kind: "error", message: "Signed out." }, { kind: "done", isError: true })));
  expect(await startBackgroundChat(request)).toEqual({ ok: true, sessionId: "fix-1" });
  await vi.waitFor(() => expect(settled).toHaveBeenCalledWith({ sessionId: "fix-1", familiarId: "nova", ok: false }));
});
test("a dropped connection claims neither success nor failure", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => stream({ kind: "session", sessionId: "fix-1" })));
  expect((await startBackgroundChat(request)).ok).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(settled).not.toHaveBeenCalled();
});
test.each([
  ["a refusal", async () => Response.json({ ok: false, error: "No access to this project." }, { status: 403 }), false, "No access to this project."],
  ["a failure before the chat exists", async () => stream({ kind: "error", message: "Runtime not found." }), false, "Runtime not found."],
  ["an answer without a reason", async () => new Response("", { status: 502 }), true, "Couldn’t confirm that the fix started. Look for it in your chats before trying again."],
  ["a lost request", async () => { throw new Error("offline"); }, true, "Couldn’t confirm that the fix started. Look for it in your chats before trying again."],
])("%s says whether anything could have run", async (_name, reply, sent, error) => {
  vi.stubGlobal("fetch", vi.fn(reply));
  expect(await startBackgroundChat(request)).toEqual({ ok: false, sent, error });
  expect(settled).not.toHaveBeenCalled();
});
