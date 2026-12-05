// @ts-nocheck — react-test-renderer ships no types; matches the convention
// in right-chat-panel-behavior.test.tsx and chat-title-sparkle-behavior.test.tsx.
//
// Behavioral proof of the cave-rl980 Task 4 final fix at the ChatRouter
// layer: archiveChat/deleteChat/setChatArchived/discardVoiceSessionIfEmpty
// are all async, so ChatView's onBack/onVoiceSessionDiscarded can arrive
// after the router has ALREADY navigated to a different session (a thread
// switch, or a familiar switch — both just move `view.sessionId` to a
// different value from ChatRouter's point of view). Both call sites must
// only actually navigate when the router is STILL displaying the exact
// session the completion names; a stale completion for an abandoned session
// must be a silent no-op instead of clobbering whatever the user is now
// looking at.
//
// ChatView itself is mocked to a thin capturing stub (982 real lines, heavy
// fetch/dictation/voice machinery unrelated to this router-level contract) —
// this suite is about ChatRouter's OWN view-state wiring, not ChatView's
// internals. Every other ChatRouter dependency that assumes a live `window`
// (project overrides, the mobile-viewport hook, sidebar persistence) or hits
// the network (useProjects) is stubbed the same way chat-sidebar-wiring.
// behavior.test.ts already does for this codebase (vi.stubGlobal("window",
// ...) + vi.stubGlobal("fetch", ...)), since no test here mounts jsdom.
//
// "Controllable promise", not a timing sleep: each scenario below opens a
// manual resolve/reject-free Promise standing in for the in-flight PATCH/
// DELETE request, switches the router to a different session while that
// promise is still pending, and only THEN resolves it — deterministically
// proving the switch truly preceded the completion, with no reliance on
// real timers.
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const chatView = vi.hoisted(() => ({
  latestProps: null as Record<string, unknown> | null,
  mounts: 0,
}));

vi.mock("@/components/chat-view", async () => {
  const { forwardRef, useEffect, useImperativeHandle } = await import("react");
  const ChatView = forwardRef(function MockChatView(props: Record<string, unknown>, ref: unknown) {
    chatView.latestProps = props;
    useEffect(() => { chatView.mounts += 1; }, []);
    useImperativeHandle(ref, () => ({
      clearTranscript: () => {},
      runSlash: () => {},
    }));
    return null;
  });
  return { ChatView, DEFAULT_CHAT_COMPOSER_DRAFT_KEY: "cave:chat-composer-draft:v1" };
});

vi.mock("@/components/chat-list", () => ({ ChatList: () => null }));
vi.mock("@/components/new-chat-launch", () => ({ NewChatLaunch: () => null }));
vi.mock("@/components/familiar-chatout-codex", () => ({ FamiliarChatoutCodexSurface: () => null }));
vi.mock("@/lib/feature-flags", () => ({ caveChatoutCodex: () => false }));
vi.mock("@/lib/use-viewport", () => ({ useIsMobile: () => false, useIsCoarsePointer: () => false }));
// Stable (module-level, not freshly literal-constructed per call) return
// values throughout: several of these feed useMemo/useEffect dependency
// arrays by reference in the real hooks (useSyncExternalStore snapshots,
// SWR-cached payloads, …), and a mock returning a brand-new object/array
// literal on every call breaks that referential stability, which can drive
// an effect into a render loop instead of settling.
const noArchivedFamiliars = {};
const noProjectOverrides = {};
const noProjects = { projects: [] as never[] };
vi.mock("@/lib/use-project-overrides", () => ({ useProjectOverrides: () => noProjectOverrides }));
vi.mock("@/lib/cave-familiar-archive", () => ({ useArchivedFamiliars: () => noArchivedFamiliars }));
vi.mock("@/lib/use-projects", () => ({ useProjects: () => noProjects }));

vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce: vi.fn() }) }));

import { ChatRouter, type ChatRouterHandle } from "@/components/chat-router";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function familiar(id: string, display_name = id) {
  return { id, display_name, role: "familiar" };
}

function sessionRow(id: string, familiarId: string, iso: string) {
  return {
    id,
    project_root: "/work/chat-router-removal-race",
    harness: "codex",
    title: id,
    status: "completed",
    exit_code: null,
    archived_at: null,
    created_at: iso,
    updated_at: iso,
    attention: { state: "none", since: null, reason: null },
    origin: "chat",
    hasLocalConversation: false,
    familiarId,
  };
}

/** Controllable stand-in for an in-flight PATCH/DELETE: nothing runs until
 *  the test calls `settle()`, so the ordering (begin → switch → settle) is
 *  explicit and deterministic rather than relying on microtask timing. */
function deferred<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

let renderer: ReactTestRenderer;

beforeEach(() => {
  vi.stubGlobal("window", {
    localStorage: {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    },
    location: { hash: "" },
    history: { replaceState: vi.fn(), pushState: vi.fn() },
    matchMedia: vi.fn(() => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: vi.fn(() => true),
  });
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("network disabled in test"))));
  chatView.latestProps = null;
  chatView.mounts = 0;
});

afterEach(async () => {
  if (renderer) await act(async () => renderer.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("workspace browse changes and delayed familiar hydration preserve the open chat and its mount", async () => {
  const cody = familiar("cody");
  const sage = familiar("sage");
  const current = { ...sessionRow("beta-chat", cody.id, "2026-09-01T00:00:00Z"), project_root: "/beta" };
  const ref = { current: null as ChatRouterHandle | null };
  const props = {
    ref,
    familiar: cody,
    familiars: [cody, sage],
    sessions: [current],
    browseScope: { selection: "beta", ready: true },
    onSessionsDeleted: vi.fn(),
  };
  await act(async () => { renderer = create(<ChatRouter {...props} />); });
  await act(async () => { ref.current!.openSession(current.id); });
  const mounts = chatView.mounts;
  const composeInstance = chatView.latestProps!.composeInstance;
  // The newly restored project crew and its filtered poll arrive after the
  // user already opened Beta. Neither is a manual familiar-switch intent.
  await act(async () => {
    renderer.update(<ChatRouter {...props} familiar={sage} sessions={[]} browseScope={{ selection: "alpha", ready: false }} />);
  });
  expect(ref.current!.currentSessionId()).toBe(current.id);
  expect(ref.current!.currentFamiliarId()).toBe(cody.id);
  expect(chatView.latestProps!.session).toBe(current);
  expect(chatView.latestProps!.familiar).toBe(cody);
  expect(chatView.latestProps!.composeInstance).toBe(composeInstance);
  expect(chatView.mounts).toBe(mounts);
  await act(async () => {
    renderer.update(<ChatRouter {...props} familiar={sage} familiars={[sage]} sessions={[]} browseScope={{ selection: "alpha", ready: true }} />);
  });
  expect(ref.current!.currentSessionId()).toBe(current.id);
  expect(ref.current!.currentFamiliarId()).toBe(cody.id);
  expect(chatView.latestProps!.familiar).toBe(cody);
  expect(chatView.mounts).toBe(mounts);
  // Explicit header/palette switches use this imperative fresh-compose path,
  // not the asynchronous familiar prop effect.
  await act(async () => { ref.current!.newChat(undefined, undefined, sage.id); });
  expect(ref.current!.currentSessionId()).toBeNull();
  expect(ref.current!.currentFamiliarId()).toBe(sage.id);
  expect(chatView.latestProps!.familiar).toBe(sage);
  expect(chatView.latestProps!.session).toBeNull();
  expect(chatView.latestProps!.composeInstance).toBeGreaterThan(composeInstance);
});

test("a late session owner supersedes a different route hint even while the owner is absent from the roster", async () => {
  const cody = familiar("cody");
  const sage = familiar("sage");
  const session = sessionRow("late-owner", sage.id, "2026-09-01T00:00:00Z");
  const ref = { current: null as ChatRouterHandle | null };
  const props = { ref, familiar: cody, familiars: [cody], sessions: [], onSessionsDeleted: vi.fn() };
  await act(async () => { renderer = create(<ChatRouter {...props} />); });
  await act(async () => { ref.current!.openSession(session.id, undefined, undefined, cody.id); });
  expect(ref.current!.currentFamiliarId()).toBe(cody.id);
  await act(async () => { renderer.update(<ChatRouter {...props} sessions={[session]} />); });
  expect(ref.current!.currentFamiliarId()).toBeNull();
  await act(async () => { renderer.update(<ChatRouter {...props} sessions={[session]} familiars={[cody, sage]} />); });
  expect(chatView.latestProps!.familiar).toBe(sage);
  expect(chatView.latestProps!.session).toBe(session);
});

test("global projects update a mounted blank compose, but never rebind an open or newly promoted chat", async () => {
  const cody = familiar("cody");
  const ref = { current: null as ChatRouterHandle | null };
  const props = {
    ref,
    familiar: cody,
    familiars: [cody],
    sessions: [],
    browseScope: { selection: "alpha", ready: true },
    composeProjectRoot: "/alpha",
    onSessionsDeleted: vi.fn(),
  };
  await act(async () => { renderer = create(<ChatRouter {...props} />); });
  expect(chatView.latestProps!.projectRoot).toBe("/alpha");
  const mounts = chatView.mounts;
  const composeInstance = chatView.latestProps!.composeInstance;
  await act(async () => {
    renderer.update(<ChatRouter {...props} browseScope={{ selection: "beta", ready: true }} composeProjectRoot="/beta" />);
  });
  expect(chatView.latestProps!.projectRoot).toBe("/beta");
  expect(chatView.latestProps!.composeInstance).toBe(composeInstance);
  expect(chatView.mounts).toBe(mounts);
  await act(async () => { ref.current!.newChat("/beta/.worktrees/task", undefined, cody.id); });
  expect(chatView.latestProps!.projectRoot).toBe("/beta/.worktrees/task");
  const taskMounts = chatView.mounts;
  const stalePromotion = chatView.latestProps!.onSessionStarted;
  const taskComposeInstance = chatView.latestProps!.composeInstance;
  await act(async () => {
    renderer.update(<ChatRouter {...props} />);
  });
  expect(chatView.latestProps!.projectRoot).toBe("/alpha");
  expect(chatView.mounts).toBe(taskMounts);
  await act(async () => {
    stalePromotion({ newSessionId: "old-task", expectedSessionId: null, composeInstance: taskComposeInstance });
  });
  expect(ref.current!.currentSessionId()).toBeNull();
  await act(async () => {
    chatView.latestProps!.onSessionStarted({ newSessionId: "new-alpha", expectedSessionId: null, composeInstance: taskComposeInstance });
  });
  expect(ref.current!.currentSessionId()).toBe("new-alpha");
  await act(async () => {
    renderer.update(<ChatRouter {...props} browseScope={{ selection: "beta", ready: true }} composeProjectRoot="/beta" />);
  });
  expect(chatView.latestProps!.projectRoot).toBe("/alpha");
  expect(chatView.mounts).toBe(taskMounts);
});

test("the first send freezes compose identity before a server session id arrives", async () => {
  const cody = familiar("cody");
  const ref = { current: null as ChatRouterHandle | null };
  const props = {
    ref, familiar: cody, familiars: [cody], sessions: [],
    browseScope: { selection: "alpha", ready: true },
    composeProjectRoot: "/alpha", onSessionsDeleted: vi.fn(),
  };
  await act(async () => { renderer = create(<ChatRouter {...props} />); });
  const mounts = chatView.mounts;
  const composeInstance = chatView.latestProps!.composeInstance;
  await act(async () => { chatView.latestProps!.onComposeStarted(); });
  await act(async () => {
    renderer.update(<ChatRouter {...props} browseScope={{ selection: "beta", ready: true }} composeProjectRoot="/beta" />);
  });
  expect(chatView.latestProps!.projectRoot).toBe("/alpha");
  expect(chatView.mounts).toBe(mounts);
  await act(async () => {
    chatView.latestProps!.onSessionStarted({ newSessionId: "alpha-send", expectedSessionId: null, composeInstance });
  });
  expect(ref.current!.currentSessionId()).toBe("alpha-send");
  expect(chatView.latestProps!.projectRoot).toBe("/alpha");
});

describe("ChatRouter onBack is conditional on the removed session still being displayed (cave-rl980 Task 4 final review)", () => {
  test("thread switch: archiving S, then switching to T before the PATCH settles, never navigates T away once the stale onBack arrives", async () => {
    const cody = familiar("cody", "Cody");
    const sessionS = sessionRow("cody-s", "cody", "2026-01-01T00:00:00.000Z");
    const sessionT = sessionRow("cody-t", "cody", "2026-01-05T00:00:00.000Z");
    const ref = { current: null as ChatRouterHandle | null };

    await act(async () => {
      renderer = create(
        <ChatRouter
          ref={ref as never}
          familiar={cody}
          familiars={[cody]}
          sessions={[sessionS, sessionT]}
          onSessionsDeleted={vi.fn()}
          compact
          syncUrlHash={false}
          enableSplitPanes={false}
        />,
      );
    });

    await act(async () => {
      ref.current!.openSession("cody-s");
    });
    expect(ref.current!.currentSessionId()).toBe("cody-s");

    // Capture the exact onBack instance ChatView's in-flight archiveChat(S)
    // would retain right now — a controllable promise stands in for the
    // PATCH request archiveChat awaits before ever calling this.
    const staleOnBack = chatView.latestProps!.onBack as (sessionId: string | null) => void;
    const archivePatch = deferred<void>();

    // The user switches to a different thread (T) under the SAME familiar
    // while the archive of S is still in flight.
    await act(async () => {
      ref.current!.openSession("cody-t");
    });
    expect(ref.current!.currentSessionId()).toBe("cody-t");

    // The archive PATCH settles now — late, after the user already left S —
    // and fires the same onBack(sessionId) archiveChat always fires on
    // success, using the closure captured before the switch.
    await act(async () => {
      archivePatch.settle();
      await archivePatch.promise;
      staleOnBack("cody-s");
    });

    // T must remain exactly where the user left it — never clobbered back
    // to the session list by S's now-irrelevant completion.
    expect(ref.current!.currentSessionId()).toBe("cody-t");
    expect(chatView.latestProps!.sessionId).toBe("cody-t");
  });

  test("familiar switch: archiving S, then switching to a different familiar's thread T before the PATCH settles, never navigates T away", async () => {
    const cody = familiar("cody", "Cody");
    const nova = familiar("nova", "Nova");
    const sessionS = sessionRow("cody-s", "cody", "2026-01-01T00:00:00.000Z");
    const sessionT = sessionRow("nova-t", "nova", "2026-01-01T00:00:00.000Z");
    const ref = { current: null as ChatRouterHandle | null };

    await act(async () => {
      renderer = create(
        <ChatRouter
          ref={ref as never}
          familiar={cody}
          familiars={[cody, nova]}
          sessions={[sessionS, sessionT]}
          onSessionsDeleted={vi.fn()}
          compact
          syncUrlHash={false}
          enableSplitPanes={false}
        />,
      );
    });

    await act(async () => {
      ref.current!.openSession("cody-s");
    });
    expect(ref.current!.currentSessionId()).toBe("cody-s");

    const staleOnBack = chatView.latestProps!.onBack as (sessionId: string | null) => void;
    const archivePatch = deferred<void>();

    // The user switches to a different familiar's thread (nova/T) while the
    // archive of cody's S is still in flight — exactly what RightChatPanel's
    // familiar-resolution effect does via the same imperative openSession.
    await act(async () => {
      ref.current!.openSession("nova-t");
    });
    expect(ref.current!.currentSessionId()).toBe("nova-t");

    await act(async () => {
      archivePatch.settle();
      await archivePatch.promise;
      staleOnBack("cody-s");
    });

    expect(ref.current!.currentSessionId()).toBe("nova-t");
    expect(chatView.latestProps!.sessionId).toBe("nova-t");
  });

  test("an onBack for the session still actually showing DOES navigate to the list — the conditional guard is not a blanket no-op", async () => {
    const cody = familiar("cody", "Cody");
    const sessionS = sessionRow("cody-s", "cody", "2026-01-01T00:00:00.000Z");
    const ref = { current: null as ChatRouterHandle | null };

    await act(async () => {
      renderer = create(
        <ChatRouter
          ref={ref as never}
          familiar={cody}
          familiars={[cody]}
          sessions={[sessionS]}
          onSessionsDeleted={vi.fn()}
          compact
          syncUrlHash={false}
          enableSplitPanes={false}
        />,
      );
    });

    await act(async () => {
      ref.current!.openSession("cody-s");
    });
    expect(ref.current!.currentSessionId()).toBe("cody-s");

    await act(async () => {
      (chatView.latestProps!.onBack as (sessionId: string | null) => void)("cody-s");
    });

    // Still showing cody-s when its own onBack fires: this DOES clear —
    // proves the fix is a targeted equality check, not an accidental no-op.
    expect(ref.current!.currentSessionId()).toBe(null);
  });
});

describe("ChatRouter onVoiceSessionDiscarded is conditional the same way (cave-rl980 Task 4 final review)", () => {
  test("discarding a promoted voice session S, then switching to T before the DELETE settles, never yanks T back to a blank compose", async () => {
    const cody = familiar("cody", "Cody");
    const sessionS = sessionRow("cody-s", "cody", "2026-01-01T00:00:00.000Z");
    const sessionT = sessionRow("cody-t", "cody", "2026-01-05T00:00:00.000Z");
    const ref = { current: null as ChatRouterHandle | null };

    await act(async () => {
      renderer = create(
        <ChatRouter
          ref={ref as never}
          familiar={cody}
          familiars={[cody]}
          sessions={[sessionS, sessionT]}
          onSessionsDeleted={vi.fn()}
          compact
          syncUrlHash={false}
          enableSplitPanes={false}
        />,
      );
    });

    await act(async () => {
      ref.current!.openSession("cody-s");
    });
    expect(ref.current!.currentSessionId()).toBe("cody-s");

    // Captures the onVoiceSessionDiscarded instance the discard's in-flight
    // DELETE ?ifEmpty=1 request would retain right now.
    const staleOnVoiceSessionDiscarded =
      chatView.latestProps!.onVoiceSessionDiscarded as (sessionId: string) => void;
    const discardDelete = deferred<void>();

    // User switches threads while the discard is still in flight.
    await act(async () => {
      ref.current!.openSession("cody-t");
    });
    expect(ref.current!.currentSessionId()).toBe("cody-t");

    await act(async () => {
      discardDelete.settle();
      await discardDelete.promise;
      staleOnVoiceSessionDiscarded("cody-s");
    });

    // T must survive — never reset to a fresh blank compose by S's stale
    // discard completion.
    expect(ref.current!.currentSessionId()).toBe("cody-t");
    expect(chatView.latestProps!.sessionId).toBe("cody-t");
  });

  test("discarding S, then switching familiar to T before the DELETE settles, never yanks T back to a blank compose", async () => {
    const cody = familiar("cody", "Cody");
    const nova = familiar("nova", "Nova");
    const sessionS = sessionRow("cody-s", "cody", "2026-01-01T00:00:00.000Z");
    const sessionT = sessionRow("nova-t", "nova", "2026-01-01T00:00:00.000Z");
    const ref = { current: null as ChatRouterHandle | null };

    await act(async () => {
      renderer = create(
        <ChatRouter
          ref={ref as never}
          familiar={cody}
          familiars={[cody, nova]}
          sessions={[sessionS, sessionT]}
          onSessionsDeleted={vi.fn()}
          compact
          syncUrlHash={false}
          enableSplitPanes={false}
        />,
      );
    });

    await act(async () => {
      ref.current!.openSession("cody-s");
    });
    expect(ref.current!.currentSessionId()).toBe("cody-s");

    const staleOnVoiceSessionDiscarded =
      chatView.latestProps!.onVoiceSessionDiscarded as (sessionId: string) => void;
    const discardDelete = deferred<void>();

    await act(async () => {
      ref.current!.openSession("nova-t");
    });
    expect(ref.current!.currentSessionId()).toBe("nova-t");

    await act(async () => {
      discardDelete.settle();
      await discardDelete.promise;
      staleOnVoiceSessionDiscarded("cody-s");
    });

    expect(ref.current!.currentSessionId()).toBe("nova-t");
    expect(chatView.latestProps!.sessionId).toBe("nova-t");
  });

  test("an onVoiceSessionDiscarded for the session still actually showing DOES reset to a blank compose", async () => {
    const cody = familiar("cody", "Cody");
    const sessionS = sessionRow("cody-s", "cody", "2026-01-01T00:00:00.000Z");
    const ref = { current: null as ChatRouterHandle | null };

    await act(async () => {
      renderer = create(
        <ChatRouter
          ref={ref as never}
          familiar={cody}
          familiars={[cody]}
          sessions={[sessionS]}
          onSessionsDeleted={vi.fn()}
          compact
          syncUrlHash={false}
          enableSplitPanes={false}
        />,
      );
    });

    await act(async () => {
      ref.current!.openSession("cody-s");
    });
    expect(ref.current!.currentSessionId()).toBe("cody-s");

    await act(async () => {
      (chatView.latestProps!.onVoiceSessionDiscarded as (sessionId: string) => void)("cody-s");
    });

    expect(ref.current!.currentSessionId()).toBe(null);
    expect(chatView.latestProps!.sessionId).toBe(null);
  });
});

describe("stale-removal guards stay atomic even when a switch and the stale completion land in the SAME batch (fix 3, cave-rl980 Task 4 final review)", () => {
  // The tests above prove the SEQUENTIAL ordering (switch fully commits,
  // THEN the stale completion arrives) — viewRef.current is already correct
  // by then, since a render landed in between. These prove the harder,
  // previously-unguarded case: the switch and the stale completion are BOTH
  // invoked inside the SAME act(), with no render/commit landing between
  // them. A ref assigned during render (viewRef) only advances once per
  // commit, so a pre-check against it would still read the PRE-batch session
  // here — the fix threads the equality check through setView's own
  // functional updater instead, which React resolves in enqueue order
  // regardless of how many updates land in one batch.
  test("thread switch: opening T and a stale onBack(S) fired in the SAME act/commit still leaves T active", async () => {
    const cody = familiar("cody", "Cody");
    const sessionS = sessionRow("cody-s", "cody", "2026-01-01T00:00:00.000Z");
    const sessionT = sessionRow("cody-t", "cody", "2026-01-05T00:00:00.000Z");
    const ref = { current: null as ChatRouterHandle | null };

    await act(async () => {
      renderer = create(
        <ChatRouter
          ref={ref as never}
          familiar={cody}
          familiars={[cody]}
          sessions={[sessionS, sessionT]}
          onSessionsDeleted={vi.fn()}
          compact
          syncUrlHash={false}
          enableSplitPanes={false}
        />,
      );
    });

    await act(async () => {
      ref.current!.openSession("cody-s");
    });
    expect(ref.current!.currentSessionId()).toBe("cody-s");

    const staleOnBack = chatView.latestProps!.onBack as (sessionId: string | null) => void;

    // Both calls happen inside the SAME act — no intervening render.
    await act(async () => {
      ref.current!.openSession("cody-t");
      staleOnBack("cody-s");
    });

    expect(ref.current!.currentSessionId()).toBe("cody-t");
    expect(chatView.latestProps!.sessionId).toBe("cody-t");
  });

  test("familiar switch: opening a different familiar's T and a stale onBack(S) fired in the SAME act/commit still leaves T active", async () => {
    const cody = familiar("cody", "Cody");
    const nova = familiar("nova", "Nova");
    const sessionS = sessionRow("cody-s", "cody", "2026-01-01T00:00:00.000Z");
    const sessionT = sessionRow("nova-t", "nova", "2026-01-01T00:00:00.000Z");
    const ref = { current: null as ChatRouterHandle | null };

    await act(async () => {
      renderer = create(
        <ChatRouter
          ref={ref as never}
          familiar={cody}
          familiars={[cody, nova]}
          sessions={[sessionS, sessionT]}
          onSessionsDeleted={vi.fn()}
          compact
          syncUrlHash={false}
          enableSplitPanes={false}
        />,
      );
    });

    await act(async () => {
      ref.current!.openSession("cody-s");
    });
    expect(ref.current!.currentSessionId()).toBe("cody-s");

    const staleOnBack = chatView.latestProps!.onBack as (sessionId: string | null) => void;

    await act(async () => {
      ref.current!.openSession("nova-t");
      staleOnBack("cody-s");
    });

    expect(ref.current!.currentSessionId()).toBe("nova-t");
    expect(chatView.latestProps!.sessionId).toBe("nova-t");
  });

  test("onVoiceSessionDiscarded: opening T and a stale discard for S fired in the SAME act/commit still leaves T active", async () => {
    const cody = familiar("cody", "Cody");
    const sessionS = sessionRow("cody-s", "cody", "2026-01-01T00:00:00.000Z");
    const sessionT = sessionRow("cody-t", "cody", "2026-01-05T00:00:00.000Z");
    const ref = { current: null as ChatRouterHandle | null };

    await act(async () => {
      renderer = create(
        <ChatRouter
          ref={ref as never}
          familiar={cody}
          familiars={[cody]}
          sessions={[sessionS, sessionT]}
          onSessionsDeleted={vi.fn()}
          compact
          syncUrlHash={false}
          enableSplitPanes={false}
        />,
      );
    });

    await act(async () => {
      ref.current!.openSession("cody-s");
    });
    expect(ref.current!.currentSessionId()).toBe("cody-s");

    const staleOnVoiceSessionDiscarded =
      chatView.latestProps!.onVoiceSessionDiscarded as (sessionId: string) => void;

    await act(async () => {
      ref.current!.openSession("cody-t");
      staleOnVoiceSessionDiscarded("cody-s");
    });

    expect(ref.current!.currentSessionId()).toBe("cody-t");
    expect(chatView.latestProps!.sessionId).toBe("cody-t");
  });
});

describe("ChatRouter reports every distinct compose attempt even when sessionId stays null throughout (fix 2, cave-rl980 Task 4 review)", () => {
  // RightChatPanel retains a stale selection while awaiting a removal's
  // roster confirmation (pendingRemovalRef), consumed by "the very next
  // active-session report of any kind" — but a null->null transition (list ->
  // a fresh compose, or one blank compose replaced by another) never changed
  // the plain session-id value on its own, so without this fix the consumer
  // never learns a brand-new compose has already superseded what it's
  // waiting on. composeInstance is the router's own existing, purpose-built
  // nonce for exactly "a new blank-compose attempt" and is already bumped at
  // every real compose-entry call site (imperative newChat, ChatList's
  // onNewChat, the familiar-switch effect) — folding it into the reported
  // identity while the session id stays null is what closes the gap.
  test("a second imperative newChat() while already on a blank compose (null -> null) still fires onActiveSessionChange again", async () => {
    const cody = familiar("cody", "Cody");
    const sessionS = sessionRow("cody-s", "cody", "2026-01-01T00:00:00.000Z");
    const ref = { current: null as ChatRouterHandle | null };
    const onActiveSessionChange = vi.fn();

    await act(async () => {
      renderer = create(
        <ChatRouter
          ref={ref as never}
          familiar={cody}
          familiars={[cody]}
          sessions={[sessionS]}
          onSessionsDeleted={vi.fn()}
          onActiveSessionChange={onActiveSessionChange}
          compact
          syncUrlHash={false}
          enableSplitPanes={false}
        />,
      );
    });

    await act(async () => {
      ref.current!.openSession("cody-s");
    });
    expect(onActiveSessionChange).toHaveBeenLastCalledWith("cody-s");
    const callsAfterOpen = onActiveSessionChange.mock.calls.length;

    // First "new chat": null after a real session id — always reported even
    // without this fix, since the plain value itself changes. A baseline,
    // not the behavior under test.
    await act(async () => {
      ref.current!.newChat(undefined, undefined, "cody");
    });
    expect(onActiveSessionChange).toHaveBeenLastCalledWith(null);
    const callsAfterFirstNewChat = onActiveSessionChange.mock.calls.length;
    expect(callsAfterFirstNewChat).toBe(callsAfterOpen + 1);

    // Second "new chat" while ALREADY on a blank compose: sessionId is null
    // both before and after. This IS a distinct compose attempt the fix must
    // still surface.
    await act(async () => {
      ref.current!.newChat(undefined, undefined, "cody");
    });
    expect(onActiveSessionChange.mock.calls.length).toBe(callsAfterFirstNewChat + 1);
    expect(onActiveSessionChange).toHaveBeenLastCalledWith(null);
  });

  test("a promotion (null -> a real session id) still reports exactly once per actual value change — promotions do not bump composeInstance, so this fix never doubles that report", async () => {
    const cody = familiar("cody", "Cody");
    const sessionS = sessionRow("cody-s", "cody", "2026-01-01T00:00:00.000Z");
    const ref = { current: null as ChatRouterHandle | null };
    const onActiveSessionChange = vi.fn();

    await act(async () => {
      renderer = create(
        <ChatRouter
          ref={ref as never}
          familiar={cody}
          familiars={[cody]}
          sessions={[sessionS]}
          onSessionsDeleted={vi.fn()}
          onActiveSessionChange={onActiveSessionChange}
          compact
          syncUrlHash={false}
          enableSplitPanes={false}
        />,
      );
    });

    // A real, unambiguous baseline session — sidesteps the chat-first boot
    // effect's own silent (unreported, "mount never notifies") auto-compose
    // so the two transitions under test below are unambiguous.
    await act(async () => {
      ref.current!.openSession("cody-s");
    });
    expect(onActiveSessionChange).toHaveBeenLastCalledWith("cody-s");

    await act(async () => {
      ref.current!.newChat(undefined, undefined, "cody");
    });
    expect(onActiveSessionChange).toHaveBeenLastCalledWith(null);
    const callsAfterNewChat = onActiveSessionChange.mock.calls.length;

    // shouldRouterPromoteSession requires the promotion request's
    // composeInstance to match the router's current one — read it straight
    // off the mocked ChatView's own latest props (the real prop ChatRouter
    // passes it) so this stays correct regardless of how many composes
    // preceded it.
    const currentComposeInstance = (chatView.latestProps as { composeInstance?: number }).composeInstance;
    await act(async () => {
      (chatView.latestProps!.onSessionStarted as (request: unknown) => void)({
        newSessionId: "cody-promoted",
        expectedSessionId: null,
        composeInstance: currentComposeInstance,
      });
    });
    expect(onActiveSessionChange).toHaveBeenLastCalledWith("cody-promoted");
    expect(onActiveSessionChange.mock.calls.length).toBe(callsAfterNewChat + 1); // exactly one more report
  });
});

console.log("chat-router-removal-race.test.tsx wired");

test("changing the global familiar filter preserves the recipient of an open draft and a started chat", async () => {
  const cody = familiar("cody");
  const sage = familiar("sage");
  const ref = { current: null as ChatRouterHandle | null };
  const props = {
    ref,
    familiar: cody,
    familiars: [cody, sage],
    sessions: [],
    browseScope: { selection: "all", familiarIds: ["cody"], ready: true },
    onSessionsDeleted: vi.fn(),
  };
  await act(async () => { renderer = create(<ChatRouter {...props} />); });
  expect(chatView.latestProps!.familiar).toBe(cody);
  const mounts = chatView.mounts;
  const composeInstance = chatView.latestProps!.composeInstance;
  // Browsing another familiar keeps the current draft attached to Cody.
  await act(async () => {
    renderer.update(<ChatRouter {...props} familiar={sage} browseScope={{ selection: "all", familiarIds: ["sage"], ready: true }} />);
  });
  expect(chatView.latestProps!.familiar).toBe(cody);
  expect(chatView.latestProps!.projectRoot).toBeUndefined();
  expect(chatView.latestProps!.composeInstance).toBe(composeInstance);
  expect(chatView.mounts).toBe(mounts, "the draft is not remounted");
  // Once the compose has started (first send), a later switch leaves it alone.
  await act(async () => { chatView.latestProps!.onComposeStarted?.(); });
  await act(async () => {
    renderer.update(<ChatRouter {...props} familiar={cody} browseScope={{ selection: "all", familiarIds: ["cody"], ready: true }} />);
  });
  expect(chatView.latestProps!.familiar).toBe(cody);
});

test("openSession opens an unlisted thread under the familiar the caller names (#5584)", async () => {
  const cody = familiar("cody");
  const sage = familiar("sage");
  const ref = { current: null as ChatRouterHandle | null };
  await act(async () => {
    renderer = create(
      <ChatRouter
        ref={ref}
        familiar={cody}
        familiars={[cody, sage]}
        sessions={[]}
        browseScope={{ selection: "all", ready: true }}
        onSessionsDeleted={vi.fn()}
      />,
    );
  });
  await act(async () => { ref.current!.openSession("sage-thread", undefined, undefined, sage.id); });
  expect(ref.current!.currentSessionId()).toBe("sage-thread");
  expect(ref.current!.currentFamiliarId()).toBe(sage.id);
});

test("Projects resumes the original blank compose identity and New chat releases it", async () => {
  const nova = familiar("nova");
  const ref = { current: null as ChatRouterHandle | null };
  const props = {
    ref, familiar: nova, familiars: [nova], sessions: [], onSessionsDeleted: vi.fn(),
    browseScope: { selection: "current-project", ready: true }, composeProjectRoot: "/work/current-project",
    initialProjectsRetryRoute: {
      sessionId: null, familiarId: "nova", projectRoot: "/work/original", composerDraftKey: "side-chat-draft", composeId: "original-compose", runtimeHost: "current-remote",
    },
  };
  await act(async () => { renderer = create(<ChatRouter {...props} />); });
  expect(chatView.latestProps).toMatchObject({ sessionId: null, projectRoot: "/work/original", composerDraftKey: "side-chat-draft", retryComposeId: "original-compose", initialRetryRuntimeHost: "current-remote" });
  await act(async () => { ref.current!.newChat("/work/other", undefined, "nova"); });
  expect(chatView.latestProps!.retryComposeId).toBeUndefined();
  expect(chatView.latestProps!.projectRoot).toBe("/work/other");
});

test("Projects restores an established chat before the desktop boot compose runs", async () => {
  const nova = familiar("nova");
  const original = sessionRow("original-chat", "nova", "2026-11-14T00:00:00Z");
  await act(async () => { renderer = create(<ChatRouter familiar={nova} familiars={[nova]} sessions={[original]} onSessionsDeleted={vi.fn()}
    initialProjectsRetryRoute={{ sessionId: "original-chat", familiarId: "nova", projectRoot: original.project_root, composerDraftKey: "main-draft", composeId: "original-chat" }} />); });
  expect(chatView.latestProps!.sessionId).toBe("original-chat");
});

for (const promotion of ["chat", "voice"] as const) {
  test(`a resumed side compose keeps its instance and draft scope through ${promotion} promotion`, async () => {
    const nova = familiar("nova");
    await act(async () => { renderer = create(<ChatRouter familiar={nova} familiars={[nova]} sessions={[]} onSessionsDeleted={vi.fn()}
      initialProjectsRetryRoute={{ sessionId: null, familiarId: "nova", projectRoot: "/work/original", composerDraftKey: "side-chat-draft", composeId: "original-compose" }} />); });
    const mounts = chatView.mounts;
    await act(async () => {
      if (promotion === "voice") chatView.latestProps!.onVoiceSessionCreated("created-chat");
      else chatView.latestProps!.onSessionStarted({ newSessionId: "created-chat", expectedSessionId: null, composeInstance: chatView.latestProps!.composeInstance });
    });
    expect(chatView.latestProps).toMatchObject({ sessionId: "created-chat", composerDraftKey: "side-chat-draft" });
    expect(chatView.mounts).toBe(mounts);
  });
}
