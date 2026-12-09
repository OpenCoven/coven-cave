// @ts-nocheck
// Projects is a section of the Familiar page (#6731). Chat neither mounts the
// console nor consumes its latch: a Projects request that reaches a mounting
// Chat is sent on to the Familiar page, which is the only consumer.
import { act, create } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { ChatSurface } from "./chat-surface";
import { consumeFamiliarProjectsPending, hasFamiliarProjectsPending, markFamiliarProjectsPending } from "@/lib/familiar-projects-events";

const router = vi.hoisted(() => ({ props: [] }));
vi.mock("@/components/chat-router", () => ({ ChatRouter: (props) => { router.props.push(props); return <div data-chat />; } }));
vi.mock("@/components/chat-view", () => ({ readProjectsRetryRoute: () => globalThis.__retryRoute ?? null, discardProjectsRetry: vi.fn() }));
vi.mock("@/components/lazy-surfaces", () => ({ GroupChatView: () => null, WorkspaceRail: () => null }));
vi.mock("@/lib/use-projects", () => ({ useProjects: () => ({ projects: [], loading: false, loadedSuccessfully: true, error: null }) }));
vi.mock("@/lib/use-project-overrides", () => ({ useProjectOverrides: () => ({}) }));
vi.mock("@/lib/use-workspace-rail-controller", () => ({ useWorkspaceRailController: () => ({ rail: {}, showInline: false }) }));
vi.mock("@/lib/familiar-resolve", () => ({ useResolvedFamiliars: () => [] }));
vi.mock("@/lib/chat-debug-store", () => ({ useChatDebugSnapshot: () => ({}), requestDebugOpen: vi.fn() }));
vi.mock("@/lib/use-measured-width", () => ({ useMeasuredWidth: () => 1200 }));
vi.mock("@/components/workspace-sidebar", () => ({ SidebarChatsSection: () => null }));
vi.mock("@/components/workspace-rail-sheet", () => ({ WorkspaceRailSheet: () => null }));
vi.mock("@/components/chat-threads-sheet", () => ({ ChatThreadsSheet: () => null }));
vi.mock("@/components/chat-thread-rail", () => ({ ChatThreadRail: () => null }));
vi.mock("@/components/code-rail-reopen", () => ({ CodeRailReopen: () => null }));
vi.mock("@/components/ui/separator-handle", () => ({ SeparatorHandle: () => null }));
vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("react-resizable-panels", () => ({
  useDefaultLayout: () => ({}), Group: ({ children }) => <div>{children}</div>,
  Panel: ({ children }) => <div>{children}</div>, Separator: () => null,
}));
vi.mock("@/components/ui/tabs", () => ({ PageTabs: ({ value, items }) => <div data-scope={value} data-tabs={items.map((item) => item.id).join(",")} /> }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { consumeFamiliarProjectsPending(); globalThis.__retryRoute = undefined; router.props = []; vi.unstubAllGlobals(); });

function stubWindow() {
  const events = new EventTarget();
  const storage = new Map();
  const navigations = [];
  events.addEventListener("cave:navigate-mode", (event) => navigations.push(event.detail?.mode));
  vi.stubGlobal("CustomEvent", class extends Event { constructor(type, options = {}) { super(type); this.detail = options.detail; } });
  vi.stubGlobal("document", { activeElement: null });
  vi.stubGlobal("window", {
    addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events), setTimeout, clearTimeout,
    localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: (key) => storage.delete(key) },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  return navigations;
}

const props = { familiars: [], sessions: [], activeFamiliar: null, activeFamiliarId: null,
  daemonRunning: false, routerRef: { current: null }, pendingProjectRoot: null,
  onSetActiveFamiliar() {}, onPendingChatActionHandled() {}, onSessionStarted() {},
  onSlashFromChat() {}, onOpenOnboarding() {}, onSessionsDeleted() {}, hideThreadRail: true,
};

test("Chat offers only Chats and sends a pending Projects request on to the Familiar page", async () => {
  const navigations = stubWindow();
  markFamiliarProjectsPending("sage");
  let renderer;
  await act(async () => { renderer = create(<ChatSurface {...props} />); });
  expect(renderer.root.findByProps({ "data-scope": "conversation" }).props["data-tabs"], "Chats is the only section").toBe("conversation");
  expect(navigations, "the request is redirected, not dropped").toContain("familiar");
  expect(hasFamiliarProjectsPending(), "the latch is left for the Familiar page to consume").toBe(true);
  expect(consumeFamiliarProjectsPending(), "with the familiar it named").toEqual({ familiarId: "sage" });
  await act(async () => { renderer.unmount(); });
});

test("a restored projects scope redirects to Familiar → Projects instead of rendering nothing", async () => {
  const navigations = stubWindow();
  let renderer;
  await act(async () => { renderer = create(<ChatSurface {...props} initialScope="projects" />); });
  expect(navigations).toContain("familiar");
  expect(hasFamiliarProjectsPending(), "the redirect is a real Projects request").toBe(true);
  expect(renderer.root.findAllByProps({ "data-scope": "conversation" }).length, "Chat settles back on Chats").toBe(1);
  await act(async () => { renderer.unmount(); });
});

test("returning to Chat after fixing access reopens the refused chat with its Retry", async () => {
  // The visit to Familiar → Projects unmounted Chat. The carry is in memory,
  // so the next mount reads its route and hands it to the router.
  stubWindow();
  const route = { sessionId: "refused-chat", familiarId: "sage", projectRoot: "/work/cave", composerDraftKey: "main", composeId: "refused-chat" };
  globalThis.__retryRoute = route;
  let renderer;
  await act(async () => { renderer = create(<ChatSurface {...props} />); });
  expect(router.props.at(-1).initialProjectsRetryRoute, "the router opens on the refused chat").toBe(route);
  await act(async () => { renderer.unmount(); });

  // Once Retry is used or the carry is dropped, a later mount starts clean.
  globalThis.__retryRoute = null;
  router.props = [];
  await act(async () => { renderer = create(<ChatSurface {...props} />); });
  expect(router.props.at(-1).initialProjectsRetryRoute).toBeNull();
  await act(async () => { renderer.unmount(); });
});
