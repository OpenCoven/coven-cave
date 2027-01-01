import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ChatModelState } from "@/lib/chat-model-state";
import type { ModelControlCapability } from "@/lib/model-control-capabilities";
import { clearSharedJsonFetch } from "@/lib/shared-json-fetch";
import { memoryStorage } from "../../../tests/fixtures/memory-storage.ts";
import { useChatModelState } from "./use-chat-model-controls";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Call = { url: string; method: string; body: Record<string, unknown> | null };
type Reply = { ok?: boolean; state?: ChatModelState; controls?: ModelControlCapability[]; access?: unknown };

let renderer: ReactTestRenderer;
let hook: ReturnType<typeof useChatModelState>;
let calls: Call[];
let read: (url: string) => Promise<Reply>;
let write: (call: Call) => Promise<Response>;
const announce = vi.fn();
const setPermissionMode = vi.fn();
const setChatAccess = vi.fn();
const setBuildAccess = vi.fn();
const setLastFailedSend = vi.fn();
const familiar = { id: "nova", display_name: "Nova", role: "Orchestrator", harness: "codex" };

const state = (effectiveModel: string, over: Partial<ChatModelState> = {}): ChatModelState => ({
  familiarId: "nova", harness: "codex", runtime: null, effectiveModel, source: "session",
  familiarDefaultModel: "house", applicationState: "saved", ...over,
});
const thinking = (...levels: string[]): ModelControlCapability => ({
  family: "reasoning", label: "Reasoning", delivery: "runtime-cli", validation: {},
  values: levels.map((value) => ({ value, label: value.toUpperCase() })),
});

beforeEach(() => {
  calls = [];
  clearSharedJsonFetch();
  for (const spy of [announce, setPermissionMode, setChatAccess, setBuildAccess, setLastFailedSend]) spy.mockClear();
  read = async () => ({ ok: true, state: state("house") });
  write = async () => Response.json({ ok: true });
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: memoryStorage() }));
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const call = { url, method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : null };
    calls.push(call);
    if (call.method !== "GET") return write(call);
    if (url.startsWith("/api/chat/model-state")) return Response.json(await read(url));
    return Response.json({ ok: false }, { status: 503 });
  });
});
afterEach(async () => {
  await act(async () => renderer.unmount());
  vi.unstubAllGlobals();
});

function Chat({ sessionId, blocked }: { sessionId: string | null; blocked: boolean }) {
  hook = useChatModelState({
    familiar, sessionId, session: null, turns: [], runtimeHost: null, composerHostValue: "local",
    thinkingEffort: "medium", responseSpeed: "balanced", permissionMode: "read", effectivePermissionMode: "read",
    buildAccess: blocked ? { available: false, code: "blocked", message: "Update Coven." } : null,
    setBuildAccess, setPermissionMode, setChatAccess, setLastFailedSend, announce,
  });
  return null;
}
const show = (sessionId: string | null, blocked = false) =>
  act(async () => { renderer = create(createElement(Chat, { sessionId, blocked })); });
const move = (sessionId: string) => act(async () => renderer.update(createElement(Chat, { sessionId, blocked: false })));
const pick = (model: string | null) => act(async () => hook.handleSelectModel(model));
const writes = () => calls.filter((call) => call.method === "PATCH").map(({ url, body }) => ({ url, body }));
const section = (id: string) => hook.composerResponseSections.filter((item) => item.id === id)[0];

test("a late answer about the chat you left doesn't change this one", async () => {
  const late = Promise.withResolvers<Reply>();
  read = (url) => url.includes("sessionId=first") ? late.promise : Promise.resolve({ ok: true, state: state("second-model") });
  await show("first");
  await move("second");
  await act(async () => late.resolve({ ok: true, state: state("first-model") }));
  expect(hook.modelState?.effectiveModel).toBe("second-model");
  expect(hook.composerModelValue).toBe("second-model");
});

test("a picked model shows at once and is saved for this chat only", async () => {
  await show("chat-1");
  const saved = Promise.withResolvers<Response>();
  write = () => saved.promise;
  await pick("fast-one");
  expect(hook.composerModelValue).toBe("fast-one");
  expect(hook.modelState?.applicationState).toBe("pending");
  expect(writes()).toEqual([{ url: "/api/chat/model-state", body: { familiarId: "nova", sessionId: "chat-1", model: "fast-one", scope: "session" } }]);
  read = async () => ({ ok: true, state: state("fast-one") });
  await act(async () => saved.resolve(Response.json({ ok: true, state: state("fast-one") })));
  expect(hook.pendingModelOverrideState).toBeUndefined();
  expect(hook.modelState?.applicationState).toBe("saved");
});

test("before the first message a pick becomes the familiar's, and going back to the default is saved as empty", async () => {
  await show(null);
  await pick("fast-one");
  await pick(null);
  expect(writes().map(({ body }) => body)).toEqual([
    { familiarId: "nova", model: "fast-one", scope: "familiar-default" },
    { familiarId: "nova", model: "", scope: "familiar-default" },
  ]);
});

test("two quick picks are saved one after the other, and the last one stays", async () => {
  await show("chat-1");
  const first = Promise.withResolvers<Response>();
  const second = Promise.withResolvers<Response>();
  write = (call) => call.body?.model === "one" ? first.promise : second.promise;
  await pick("one");
  await pick("two");
  expect(writes()).toHaveLength(1);
  read = async () => ({ ok: true, state: state("two") });
  await act(async () => first.resolve(Response.json({ ok: true, state: state("one") })));
  expect(writes().map(({ body }) => body?.model)).toEqual(["one", "two"]);
  expect(hook.modelState?.effectiveModel).toBe("two");
  await act(async () => second.resolve(Response.json({ ok: true, state: state("two") })));
  expect(hook.composerModelValue).toBe("two");
});

test("a pick that can't be saved goes back to the model the chat really uses", async () => {
  await show("chat-1");
  write = async () => { throw new TypeError("offline"); };
  await pick("fast-one");
  expect(hook.composerModelValue).toBe("house");
  expect(hook.pendingModelOverrideRef.current).toBeUndefined();
});

test("a thinking level the new model lacks moves to the nearest one and says so", async () => {
  read = async () => ({ ok: true, state: state("house"), controls: [thinking("low", "high", "xhigh")] });
  await show("chat-1");
  act(() => hook.handleModelControlChange("reasoning", "xhigh"));
  expect(hook.modelControls).toEqual({ reasoning: "xhigh" });
  read = async () => ({ ok: true, state: state("small"), controls: [thinking("low", "high")] });
  await pick("small");
  expect(hook.modelControls).toEqual({ reasoning: "high" });
  expect(announce).toHaveBeenCalledExactlyOnceWith("Thinking set to HIGH. This model does not offer Extra high.");
  act(() => hook.handleModelControlChange("reasoning", null));
  expect(hook.modelControls).toEqual({});
});

test("a chat's own model can become the familiar's default, unless it already is", async () => {
  await show("chat-1");
  expect(hook.promotableModel).toBeNull();
  act(() => hook.handlePromoteModelToDefault());
  expect(writes()).toEqual([]);
  read = async () => ({ ok: true, state: state("special") });
  await move("chat-2");
  expect(hook.promotableModel).toBe("special");
  read = async () => ({ ok: true, state: state("special", { familiarDefaultModel: "special" }) });
  await act(async () => hook.handlePromoteModelToDefault());
  expect(writes()).toEqual([{ url: "/api/chat/model-state", body: { familiarId: "nova", model: "special", scope: "familiar-default" } }]);
  expect(hook.promotableModel).toBeNull();
});

test("a runtime switch the familiar couldn't save doesn't move the chat", async () => {
  await show("chat-1");
  write = async () => Response.json({ ok: false }, { status: 500 });
  await act(async () => hook.handleSelectRuntime("claude"));
  expect(writes().map(({ url }) => url)).toEqual(["/api/config"]);
  await expect(hook.runtimeMutationRef.current).resolves.toBe(false);
  expect(hook.modelHarness).toBe("codex");
});

test("moving only this chat to a runtime leaves the familiar's settings alone", async () => {
  await show("chat-1");
  read = async () => ({ ok: true, state: state("", { harness: "claude", source: "runtime-default" }) });
  await act(async () => hook.handleSelectRuntime("claude", { keepFamiliar: true }));
  expect(writes()).toEqual([{ url: "/api/chat/model-state", body: { familiarId: "nova", sessionId: "chat-1", scope: "runtime-handoff", runtime: "claude" } }]);
  await expect(hook.runtimeMutationRef.current).resolves.toBe(true);
  expect(hook.modelHarness).toBe("claude");
});

test("Build can't be chosen where it isn't available, and Explore still can", async () => {
  await show("chat-1", true);
  const access = section("access");
  expect(access.note).toBe("Build isn't available here: Update Coven.");
  expect(access.options.filter((option) => option.disabled).map((option) => option.value)).toEqual(["full"]);
  act(() => access.onChange("full"));
  expect(setPermissionMode).not.toHaveBeenCalled();
  act(() => access.onChange("read"));
  expect(setPermissionMode).toHaveBeenCalledExactlyOnceWith("read");
  expect(setChatAccess).toHaveBeenCalledExactlyOnceWith(null);
});

test("an API key picked in one chat doesn't carry into the next", async () => {
  await show("chat-1");
  act(() => section("authentication").onChange("api-key"));
  expect(hook.effectiveCredentialMode).toBe("api-key");
  expect(section("authentication").note).toContain("OPENAI_API_KEY");
  await move("chat-2");
  expect(hook.effectiveCredentialMode).toBe("default");
});
