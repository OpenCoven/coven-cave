// Projects is a section of the Familiar page (#6731). Chat neither mounts the
// console nor consumes its latch: a Projects request that reaches a mounting
// Chat is sent on to the Familiar page, which is the only consumer.
import type { ComponentProps, ReactNode, RefObject } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import type { ChatRouter, ChatRouterHandle } from "./chat-router";
import { ChatSurface } from "./chat-surface";
import type { ProjectsRetryRoute } from "@/lib/chat-projects-retry";
import { consumeFamiliarProjectsPending, hasFamiliarProjectsPending, markFamiliarProjectsPending } from "@/lib/familiar-projects-events";

const router = vi.hoisted(() => ({
  props: [] as ComponentProps<typeof ChatRouter>[],
  retryRoute: null as ProjectsRetryRoute | null,
}));
vi.mock("@/components/chat-router", () => ({ ChatRouter: (props: ComponentProps<typeof ChatRouter>) => { router.props.push(props); return <div data-chat />; } }));
vi.mock("@/components/chat-view", () => ({ readProjectsRetryRoute: () => router.retryRoute, discardProjectsRetry: vi.fn() }));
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
  useDefaultLayout: () => ({}), Group: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Panel: ({ children }: { children?: ReactNode }) => <div>{children}</div>, Separator: () => null,
}));

// The header row has no tablist; the Group toggle's pressed state shows which
// scope Chat is on.
const groupButton = (renderer: ReactTestRenderer) => renderer.root.find((node) => node.type === "button" && String(node.props.className).includes("chat-scope-group-btn"));
const tablists = (renderer: ReactTestRenderer) => renderer.root.findAll((node) => node.props?.role === "tablist" || node.props?.ariaLabel === "Chat sections");

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { consumeFamiliarProjectsPending(); router.retryRoute = null; router.props = []; vi.unstubAllGlobals(); });

function stubWindow() {
  const events = new EventTarget();
  const storage = new Map<string, string>();
  const navigations: (string | undefined)[] = [];
  events.addEventListener("cave:navigate-mode", (event) => navigations.push((event as CustomEvent<{ mode: string } | undefined>).detail?.mode));
  vi.stubGlobal("CustomEvent", class extends Event { detail: unknown; constructor(type: string, options: CustomEventInit = {}) { super(type); this.detail = options.detail; } });
  vi.stubGlobal("document", { activeElement: null });
  vi.stubGlobal("window", {
    addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events), setTimeout, clearTimeout,
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  return navigations;
}

const props = { familiars: [], sessions: [], activeFamiliar: null, activeFamiliarId: null,
  daemonRunning: false, routerRef: { current: null }, pendingProjectRoot: null,
  onSetActiveFamiliar() {}, onPendingChatActionHandled() {}, onSessionStarted() {},
  onSlashFromChat: () => false, onOpenOnboarding() {}, onSessionsDeleted() {}, hideThreadRail: true,
};

const routerHandle = (over: Partial<ChatRouterHandle>): ChatRouterHandle => ({
  goToList() {}, newChat() {}, openSession() {}, openSessionInSplit() {}, currentSessionId: () => null,
  currentFamiliarId: () => null, clearTranscript() {}, runSlash() {}, ...over,
});

test("Chat has no section tablist and sends a pending Projects request on to the Familiar page", async () => {
  const navigations = stubWindow();
  markFamiliarProjectsPending("sage");
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatSurface {...props} />); });
  expect(tablists(renderer), "one section needs no tablist").toHaveLength(0);
  expect(groupButton(renderer).props["aria-pressed"], "Chat is on its conversations").toBe(false);
  expect(navigations, "the request is redirected, not dropped").toContain("familiar");
  expect(hasFamiliarProjectsPending(), "the latch is left for the Familiar page to consume").toBe(true);
  expect(consumeFamiliarProjectsPending(), "with the familiar it named").toEqual({ familiarId: "sage" });
  await act(async () => { renderer.unmount(); });
});

test("a restored projects scope redirects to Familiar → Projects instead of rendering nothing", async () => {
  const navigations = stubWindow();
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatSurface {...props} initialScope="projects" />); });
  expect(navigations).toContain("familiar");
  expect(hasFamiliarProjectsPending(), "the redirect is a real Projects request").toBe(true);
  expect(groupButton(renderer).props["aria-pressed"], "Chat settles back on its conversations").toBe(false);
  expect(router.props.length, "and renders the chat router again").toBeGreaterThan(0);
  await act(async () => { renderer.unmount(); });
});

test("returning to Chat after fixing access reopens the refused chat with its Retry", async () => {
  // The visit to Familiar → Projects unmounted Chat. The carry is in memory,
  // so the next mount reads its route and hands it to the router.
  stubWindow();
  const route = { sessionId: "refused-chat", familiarId: "sage", projectRoot: "/work/cave", composerDraftKey: "main", composeId: "refused-chat" };
  router.retryRoute = route;
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatSurface {...props} />); });
  expect(router.props.at(-1)?.initialProjectsRetryRoute, "the router opens on the refused chat").toBe(route);
  await act(async () => { renderer.unmount(); });

  // Once Retry is used or the carry is dropped, a later mount starts clean.
  router.retryRoute = null;
  router.props = [];
  await act(async () => { renderer = create(<ChatSurface {...props} />); });
  expect(router.props.at(-1)?.initialProjectsRetryRoute).toBeNull();
  await act(async () => { renderer.unmount(); });
});

test("the Group button is a toggle: it opens Group through the Workspace and, pressed again, returns to the chat list", async () => {
  const navigations = stubWindow();
  const goToList = vi.fn();
  const routerRef = { current: routerHandle({ goToList }) };
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatSurface {...props} routerRef={routerRef} />); });

  // From Chats the Workspace owns the move, so it can record the history entry.
  const pressed = { isConnected: true, focus: vi.fn() };
  await act(async () => { groupButton(renderer).props.onClick({ currentTarget: pressed }); });
  expect(navigations).toEqual(["groupchat"]);
  expect(goToList).not.toHaveBeenCalled();
  await act(async () => { renderer.unmount(); });

  // On Group the same button leaves it. Nothing else in the header can: the
  // Chats tab that used to is gone.
  router.props = [];
  await act(async () => { renderer = create(<ChatSurface {...props} routerRef={routerRef} initialScope="coven" />); });
  expect(groupButton(renderer).props["aria-pressed"]).toBe(true);
  expect(router.props, "Group replaces the chat router").toHaveLength(0);
  // The launcher composer takes focus on the way and is then unmounted by the
  // list, which would leave focus on the page body.
  window.requestAnimationFrame = (callback) => { callback(0); return 0; };
  await act(async () => { groupButton(renderer).props.onClick({ currentTarget: pressed }); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  expect(groupButton(renderer).props["aria-pressed"], "back on conversations").toBe(false);
  expect(goToList, "at the full chat list").toHaveBeenCalledTimes(1);
  expect(pressed.focus, "focus returns to the pressed button").toHaveBeenCalledTimes(1);
  expect(navigations, "and the Workspace records the way back to Group").toEqual(["groupchat", "chat"]);
  await act(async () => { renderer.unmount(); });
});

test("a chat asked for before the router has mounted opens once it has", async () => {
  stubWindow();
  const openSession = vi.fn();
  const goToList = vi.fn();
  const routerRef: RefObject<ChatRouterHandle | null> = { current: null };
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<ChatSurface {...props} routerRef={routerRef} initialScope="coven" />); });
  await act(async () => {
    window.dispatchEvent(new CustomEvent("cave:agents-open-session", { detail: { sessionId: "one", familiarId: "sage" } }));
    window.dispatchEvent(new CustomEvent("cave:agents-open-session", { detail: { sessionId: "two", familiarId: "sage" } }));
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  routerRef.current = routerHandle({ openSession, goToList });
  await act(async () => { renderer.update(<ChatSurface {...props} routerRef={routerRef} />); });
  expect(openSession.mock.calls, "the last request wins, once").toEqual([["two", undefined, undefined, "sage"]]);
  await act(async () => { renderer.update(<ChatSurface {...props} routerRef={routerRef} />); });
  expect(openSession).toHaveBeenCalledTimes(1);
  await act(async () => { renderer.unmount(); });
});
