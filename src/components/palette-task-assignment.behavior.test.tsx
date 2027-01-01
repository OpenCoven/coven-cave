import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { useFirstUse } from "@/components/first-use-provider";
import { createFirstUseState, type FirstUseDefaults } from "@/lib/first-use";
import type { Familiar } from "@/lib/types";
import type { ProjectsState } from "@/lib/use-projects";
import { memoryStorage, testWindow } from "../../tests/fixtures/memory-storage";
import { textContent } from "../../tests/fixtures/react-rendered-text";
import { PaletteTaskAssignment } from "./palette-task-assignment";

type FirstUse = ReturnType<typeof useFirstUse>;
const edges = vi.hoisted(() => ({ firstUse: vi.fn(), projects: vi.fn() }));
vi.mock("@/components/first-use-provider", () => ({ useFirstUse: edges.firstUse }));
vi.mock("@/lib/use-projects", () => ({ useProjects: edges.projects }));
vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/familiar-icon", () => ({ FamiliarIcon: () => null }));
vi.mock("react-dom", () => ({ createPortal: (node: ReactNode) => node }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const nova: Familiar = { id: "nova", display_name: "Nova", role: "Builder" };
const defaults: FirstUseDefaults = { projectId: "cave", familiarIds: ["nova"], actingFamiliarId: "nova" };
const payload = (step: "complete" | "project"): FirstUse["payload"] => ({
  state: { ...createFirstUseState(), step, defaults }, resolution: { kind: "ready", context: defaults }, project: null, access: [],
});
const openGuide = vi.fn();
const reload = vi.fn();
const request = vi.fn<typeof fetch>();
let renderer: ReactTestRenderer;

beforeEach(() => {
  vi.clearAllMocks();
  request.mockReset();
  setUp("complete");
  const project = { id: "cave", name: "Cave", root: "/work/cave", workspaceFamiliarIds: ["nova"], createdAt: "2026-05-01T00:00:00.000Z", updatedAt: "2026-05-01T00:00:00.000Z" };
  const state: Partial<ProjectsState> = { projects: [project], loadedSuccessfully: true, error: null, reload };
  edges.projects.mockReturnValue(state);
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("document", { body: {} });
  vi.stubGlobal("window", testWindow({ localStorage: memoryStorage(), addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

function setUp(step: "complete" | "project") {
  const state: Partial<FirstUse> = { payload: payload(step), loaded: true, open: false, openGuide, refresh: async () => payload(step) };
  edges.firstUse.mockReturnValue(state);
}
function show(title = " Write the notes ", verifyProject = vi.fn(async (): Promise<boolean | null> => true)) {
  const handlers = { onClose: vi.fn(), onCreated: vi.fn(), onCheckTasks: vi.fn() };
  act(() => {
    renderer = create(<PaletteTaskAssignment draft={{ title }} familiars={[nova]} verifyProject={verifyProject} {...handlers} />);
  });
  return { ...handlers, verifyProject };
}
const submit = () => renderer.root.findByType("form").props.onSubmit({ preventDefault() {} });
const button = (name: string) => renderer.root.findAllByType("button").find((found) => textContent(found) === name);
const alert = () => textContent(renderer.root.findAllByProps({ role: "alert" }));

test("pressing Enter twice assigns one task, to the chosen familiar and workspace", async () => {
  request.mockResolvedValue(Response.json({ ok: true, card: { id: "card-1" } }));
  const { onCreated, verifyProject } = show();
  await act(async () => { submit(); submit(); });
  expect(verifyProject).toHaveBeenCalledWith("nova", "cave", "/work/cave");
  expect(request).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({ title: "Write the notes", familiarId: "nova", projectId: "cave" });
  expect(onCreated).toHaveBeenCalledWith("card-1", nova);
});

test("a task without a name cannot be assigned", async () => {
  show("   ");
  expect(button("Assign task")?.props.disabled).toBe(true);
  await act(async () => submit());
  expect(request).not.toHaveBeenCalled();
});

test("a familiar that lost access to the workspace gets no task", async () => {
  show("Write the notes", vi.fn(async () => false));
  await act(async () => submit());
  expect(request).not.toHaveBeenCalled();
  expect(reload).toHaveBeenCalled();
  expect(alert()).toContain("Project access could not be confirmed");
});

test("a save that may have landed sends the person to Tasks instead of offering a second one", async () => {
  request.mockRejectedValue(new TypeError("Failed to fetch"));
  const { onCheckTasks } = show();
  await act(async () => submit());
  expect(alert()).toContain("The save could not be confirmed");
  expect(button("Assign task")).toBeUndefined();
  act(() => button("Check Tasks")?.props.onClick());
  expect(onCheckTasks).toHaveBeenCalled();
});

test("a refused task says why and can be tried again", async () => {
  request.mockResolvedValue(Response.json({ ok: false, error: "That title is too long." }, { status: 400 }));
  show();
  await act(async () => submit());
  expect(alert()).toBe("That title is too long.");
  expect(button("Assign task")?.props.disabled).toBe(false);
});

test("before setup is finished the button opens setup instead", () => {
  setUp("project");
  show();
  expect(button("Assign task")).toBeUndefined();
  act(() => button("Set up familiar")?.props.onClick());
  expect(openGuide).toHaveBeenCalled();
});
