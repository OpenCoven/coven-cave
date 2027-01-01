import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { CaveProject } from "@/lib/cave-projects-types";
import { clearProjectsCache } from "@/lib/use-projects-cache";
import { memoryStorage } from "../../../tests/fixtures/memory-storage.ts";
import { sessionRow } from "../../../tests/fixtures/session-row.ts";
import { useChatProjectContext, type UseChatProjectContextParams } from "./use-chat-project-context";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const project = (id: string, over: Partial<CaveProject> = {}): CaveProject => ({
  id, name: id, root: `/work/${id}`, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", access: "write", ...over,
});

let renderer: ReactTestRenderer | null = null;
let chat: ReturnType<typeof useChatProjectContext>;
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  clearProjectsCache();
  request.mockReset();
  request.mockImplementation(async () => Response.json({ ok: true, projects: [project("cave"), project("site")] }));
  const localStorage = memoryStorage();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage, setTimeout, clearTimeout }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false, visibilityState: "visible" }));
});
const close = () => act(async () => { renderer?.unmount(); renderer = null; });
afterEach(async () => {
  await close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Probe(props: UseChatProjectContextParams) {
  chat = useChatProjectContext(props);
  return null;
}
const show = (sessionId: string | null, over: Partial<UseChatProjectContextParams> = {}) => act(async () => {
  const shown = createElement(Probe, {
    familiar: { id: "nova", display_name: "Nova", role: "Maker" },
    sessionId,
    session: sessionId ? sessionRow({ id: sessionId, project_root: "/work/cave" }) : null,
    composerDraftKey: "drafts",
    linkedContext: null,
    currentSessionRef: { current: sessionId },
    ...over,
  });
  if (renderer) renderer.update(shown);
  else renderer = create(shown);
});

test("a chat can start only in a project this familiar may open", async () => {
  request.mockResolvedValueOnce(Response.json({ ok: true, projects: [project("cave", { access: undefined }), project("site")] }));
  await show(null);
  expect(chat.projects.map((entry) => entry.id)).toEqual(["site"]);
  expect(chat).toMatchObject({ projectLaunchReady: false, requestProjectRoot: "", projectLaunchMessage: "Choose a project this familiar can access before starting chat." });
  act(() => chat.setProjectIdDraft("cave"));
  expect(chat.projectLaunchReady).toBe(false);
  act(() => chat.setProjectIdDraft("site"));
  expect(chat).toMatchObject({ projectLaunchReady: true, requestProjectRoot: "/work/site" });
  expect(chat.projectLaunchRef.current).toMatchObject({ ready: true, root: "/work/site" });
});

test.each([
  ["no projects", () => Response.json({ ok: true, projects: [] }), "Add a project this familiar can access before starting chat."],
  ["a failed project list", () => Response.json({ ok: false, error: "down" }), "Projects are unavailable. Retry before starting chat."],
])("with %s, an open chat waits and says what to do", async (_name, answer, message) => {
  request.mockImplementation(async () => answer());
  await show("s1");
  expect(chat).toMatchObject({ projectLaunchReady: false, requestProjectRoot: "", projectLaunchMessage: message });
});

test("Explore chosen for one chat stays with that chat", async () => {
  await show("s1");
  act(() => chat.setChatAccess("read"));
  expect(chat.effectivePermissionMode).toBe("read");
  await show("s2");
  expect(chat.effectivePermissionMode).toBe("full");
  await show("s1");
  expect(chat.effectivePermissionMode).toBe("read");
});

test("a new chat keeps its access, project and text when its first message gives it an id", async () => {
  const adoptSpeed = vi.fn();
  await show(null);
  act(() => { chat.setChatAccess("read"); chat.setProjectIdDraft("site"); });
  act(() => chat.setInput("half a thought"));
  act(() => { chat.adoptDraftAccess("s1", adoptSpeed); chat.promoteDraft("s1"); });
  await show("s1");
  expect(chat).toMatchObject({ effectivePermissionMode: "read", resolvedProjectId: "site", input: "half a thought" });
  expect(adoptSpeed).toHaveBeenCalledExactlyOnceWith("s1");

  await show(null);
  expect(chat).toMatchObject({ effectivePermissionMode: "full", projectIdDraft: null, input: "" });
});

test("a project picked for a new chat does not follow into another chat", async () => {
  await show(null);
  act(() => chat.setProjectIdDraft("site"));
  await show("s2");
  expect(chat).toMatchObject({ resolvedProjectId: "cave", requestProjectRoot: "/work/cave" });
});

test("a project saved as the default is the one the next new chat starts in", async () => {
  await show(null);
  act(() => chat.setProjectIdDraft("site"));
  expect(chat.defaultsAlreadySaved).toBe(false);
  act(() => chat.saveNewSessionDefaults());
  expect(chat.defaultsAlreadySaved).toBe(true);
  await close();
  await show(null);
  expect(chat).toMatchObject({ projectLaunchReady: true, requestProjectRoot: "/work/site" });
});

test("an offer to set a folder up as a project is made once per folder", async () => {
  await show(null, { projectRoot: "/elsewhere" });
  expect(chat).toMatchObject({ setupCandidateRoot: "/elsewhere", setupBannerDismissed: false });
  act(() => chat.dismissSetupBanner());
  await close();
  await show(null, { projectRoot: "/elsewhere" });
  expect(chat.setupBannerDismissed).toBe(true);
  await show(null, { projectRoot: "/another" });
  expect(chat.setupBannerDismissed).toBe(false);
});
