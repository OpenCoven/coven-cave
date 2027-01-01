// Behaviour cover for the project-focus latch (PR #5461, review of #5451).
//
// The latch's other tests are latch unit tests plus source-text regexes. Those
// catch the effect being DELETED; they do not catch it being broken — a wrong
// condition or a broken focus helper leaves every regex matching. This drives
// the real component through the state that actually matters: a pending root
// set before mount, rows that arrive later, and the scroll that must follow.
import type { ReactElement, ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { resetSurfaceHistoryForTest } from "@/lib/surface-history";

import { PROJECTS_FOCUS_PROJECT_EVENT, consumeProjectFocusRequest, markProjectFocusPending } from "@/lib/familiar-projects-events";
import type { Familiar } from "@/lib/types";
import { ProjectsView } from "./projects-view";

const PROJECT = {
  id: "p-1",
  name: "Cave",
  root: "/Users/x/code/cave",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const NOVA: Familiar = { id: "nova", display_name: "Nova", role: "Researcher" };
const SAGE: Familiar = { id: "sage", display_name: "Sage", role: "Reviewer" };

type Listener = (event: unknown) => void;

const state = vi.hoisted(() => ({ loading: true, projects: [] as unknown[] }));

vi.mock("@/lib/use-projects", () => ({
  useProjects: () => ({
    projects: state.projects,
    loading: state.loading,
    error: null,
    reload: vi.fn(),
    createProject: vi.fn(),
    createProjectOrThrow: vi.fn(),
    updateRepoUrl: vi.fn(),
    renameProject: vi.fn(),
    deleteProject: vi.fn(),
  }),
}));
vi.mock("@/lib/use-refresh-on-focus", () => ({ useRefreshOnFocus: vi.fn() }));
vi.mock("@/components/project-picker", () => ({
  useAddProjectFlow: () => ({
    beginAddProject: vi.fn(), addProjectModal: null, adding: false, addError: null,
  }),
}));
vi.mock("@/components/ui/confirm-dialog", () => ({ useConfirm: () => vi.fn() }));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce: vi.fn() }) }));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: { children: ReactNode }) => <button {...props}>{children}</button>,
}));
vi.mock("@/components/ui/empty-state", () => ({ EmptyState: () => <div /> }));
vi.mock("@/components/ui/error-state", () => ({ ErrorState: () => <div /> }));
vi.mock("@/components/ui/skeleton", () => ({ SkeletonRows: () => <div /> }));
vi.mock("@/components/ui/select", () => ({
  StandardSelect: (props: Record<string, unknown>) => <select {...props} />,
}));
vi.mock("@/components/project-settings-modal", () => ({ ProjectSettingsModal: () => null }));
vi.mock("@/lib/icon", () => ({ Icon: () => <span /> }));
// The Groups pane is only where the last test starts; its contents are not under test.
vi.mock("@/components/access-groups-section", () => ({ AccessGroupsSection: () => null }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let scrolled: string[] = [];
let mounted: ReactTestRenderer[] = [];

// A view left mounted can answer the next test's focus request.
function mount(element: ReactElement): ReactTestRenderer {
  const renderer = create(element);
  mounted.push(renderer);
  return renderer;
}

beforeEach(() => {
  resetSurfaceHistoryForTest();
  state.loading = true;
  state.projects = [];
  scrolled = [];
  vi.stubGlobal("window", {
    localStorage: { getItem: () => null, setItem: () => undefined },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    requestAnimationFrame: (cb: FrameRequestCallback) => { cb(0); return 0; },
    setTimeout, clearTimeout, dispatchEvent: () => true,
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  });
  vi.stubGlobal("document", {
    getElementById: (id: string) => ({ scrollIntoView: () => scrolled.push(id) }),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  });
  // A readable, empty access snapshot. An empty object is a malformed read,
  // which hides the Access rows these cases look for (#6710).
  globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ grants: [], accessGroups: [] }) } as Response));
});

afterEach(async () => {
  await act(async () => { for (const renderer of mounted) renderer.unmount(); });
  mounted = [];
  consumeProjectFocusRequest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

test("a focus request made before the rows load is honoured once they arrive", async () => {
  // The cold path: Workspace latched a root, then ChatSurface and ProjectsView
  // mounted lazily while /api/projects was still in flight. Nothing can match
  // the root yet, so the event-based path would drop it here.
  markProjectFocusPending(PROJECT.root);

  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = mount(<ProjectsView />);
    await settle();
  });

  expect(scrolled, "nothing can be focused while the rows are still loading").toEqual([]);

  // The fetch settles.
  await act(async () => {
    state.loading = false;
    state.projects = [PROJECT];
    renderer.update(<ProjectsView />);
    await settle();
  });

  expect(
    scrolled,
    "the latched project is scrolled into view once its row exists",
  ).toEqual([`project-access-row:${PROJECT.id}`]);

  // One-shot: a later re-render must not scroll again and yank the viewport
  // away from wherever the user has since moved.
  await act(async () => {
    renderer.update(<ProjectsView />);
    await settle();
  });
  expect(scrolled.length, "the latch fires exactly once").toBe(1);
});

test("a latched root this user cannot see is dropped, not left pending", async () => {
  markProjectFocusPending("/Users/x/code/not-shared");

  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = mount(<ProjectsView />);
    await settle();
  });
  await act(async () => {
    state.loading = false;
    state.projects = [PROJECT];
    renderer.update(<ProjectsView />);
    await settle();
  });

  expect(scrolled, "an unmatched root scrolls nothing").toEqual([]);

  // And it must not linger: a later mount with different rows must not suddenly
  // scroll somewhere the user never asked for.
  await act(async () => {
    state.projects = [PROJECT, { ...PROJECT, id: "p-2", root: "/Users/x/code/not-shared" }];
    renderer.update(<ProjectsView />);
    await settle();
  });
  expect(scrolled, "a dropped request does not resurrect later").toEqual([]);
});

test("a request about one familiar's access opens the Access pane for that familiar", async () => {
  // #6451: Chat's "Open projects" on a refused turn. The person last used the
  // Groups pane, and the sidebar's familiar isn't the one whose chat was
  // refused. The row to change is on Access, under the chat's familiar.
  const familiars = [NOVA, SAGE];
  window.localStorage.getItem = (key: string) => (key === "cave:projects:pane" ? "groups" : null);
  const stored: string[] = [];
  window.localStorage.setItem = (key: string) => { stored.push(key); };
  markProjectFocusPending(PROJECT.root, "sage");

  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = mount(<ProjectsView familiars={familiars} activeFamiliarId="nova" />);
    await settle();
  });
  const picker = () => renderer.root.findAll((node) => node.type === "select" && node.props.label === "Familiar");
  expect(picker().length, "the Groups pane has no Access toolbar").toBe(0);

  await act(async () => {
    state.loading = false;
    state.projects = [PROJECT];
    renderer.update(<ProjectsView familiars={familiars} activeFamiliarId="nova" />);
    await settle();
  });

  expect(picker().length, "the Access pane is showing").toBeGreaterThan(0);
  expect(picker()[0].props.value, "for the familiar the request named").toBe("sage");
  expect(scrolled).toEqual([`project-access-row:${PROJECT.id}`]);
  expect(stored, "the saved pane preference is left alone").not.toContain("cave:projects:pane");
});


test.each(["latch", "event"])("%s focus waits for grants before consuming the destination", async (delivery) => {
  state.loading = false;
  state.projects = [PROJECT];
  const { promise: grantsReady, resolve: releaseGrants } = Promise.withResolvers<Response>();
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => url === "/api/project-grants"
    ? grantsReady
    : Response.json({}));
  const listeners = new Map<string, Listener>();
  Object.assign(window, {
    addEventListener: (type: string, handler: Listener) => { listeners.set(type, handler); },
    removeEventListener: (type: string) => { listeners.delete(type); },
  });
  if (delivery === "latch") markProjectFocusPending(PROJECT.root, "nova");
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = mount(<ProjectsView familiars={[NOVA]} activeFamiliarId="nova" />);
    await settle();
  });
  if (delivery === "event") {
    await act(async () => {
      markProjectFocusPending(PROJECT.root, "nova");
      listeners.get(PROJECTS_FOCUS_PROJECT_EVENT)!({ detail: { root: PROJECT.root, familiarId: "nova" } });
      await settle();
    });
  }
  expect(scrolled, "the Access pane still renders skeletons, not a destination row").toEqual([]);
  await act(async () => {
    releaseGrants(Response.json({ grants: [], accessGroups: [] }));
    await settle();
  });
  expect(scrolled).toEqual([`project-access-row:${PROJECT.id}`]);
  expect(consumeProjectFocusRequest(), "the ready destination is consumed once").toBeNull();
  await act(async () => { renderer.unmount(); });
});

test("a console locked to the page familiar shows no picker and leaves another familiar's request for the page", async () => {
  // #6731: on Familiar → Projects the page names the familiar and the sidebar
  // switches it. A request about a different familiar must not flash a row
  // under the wrong name: the page moves first and mounts a console for it.
  const familiars = [NOVA, SAGE];
  state.loading = false;
  state.projects = [PROJECT];
  const listeners = new Map<string, Listener>();
  Object.assign(window, {
    addEventListener: (type: string, handler: Listener) => { listeners.set(type, handler); },
    removeEventListener: (type: string) => { listeners.delete(type); },
  });

  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = mount(<ProjectsView familiars={familiars} activeFamiliarId="nova" lockFamiliar />);
    await settle();
  });
  const pickers = () => renderer.root.findAll((node) => node.type === "select" && node.props.label === "Familiar");
  expect(renderer.root.findAll((node) => node.props.placeholder === "Find a project…").length, "the Access toolbar is showing").toBeGreaterThan(0);
  expect(pickers().length, "the locked console offers no familiar picker").toBe(0);
  expect(
    renderer.root.findAll((node) => node.type === "h3" && node.props.className === "projects-access-title").length,
    "the title is a section heading under the familiar's name",
  ).toBe(1);

  await act(async () => {
    markProjectFocusPending(PROJECT.root, "sage");
    listeners.get(PROJECTS_FOCUS_PROJECT_EVENT)!({ detail: { root: PROJECT.root, familiarId: "sage" } });
    await settle();
  });
  expect(scrolled, "a request about another familiar scrolls nothing on this one's page").toEqual([]);

  // The page moved to Sage and mounted her console, which finds the latch.
  await act(async () => { renderer.unmount(); });
  await act(async () => {
    renderer = mount(<ProjectsView familiars={familiars} activeFamiliarId="sage" lockFamiliar />);
    await settle();
  });
  expect(scrolled, "the request is honoured on the familiar it named").toEqual([`project-access-row:${PROJECT.id}`]);
  expect(consumeProjectFocusRequest(), "and consumed once").toBeNull();
  await act(async () => { renderer.unmount(); });
});
