import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AGENTS_NEW_CHAT_EVENT,
  PENDING_AGENTS_NEW_CHAT_KEY,
  clearPendingAgentsNewChat,
  consumePendingAgentsNewChat,
  readPendingAgentsNewChat,
  resolveSourceChatProjectRoot,
  requestAgentsNewChat,
} from "./agents-new-chat.ts";

type FakeWindow = {
  location: { pathname: string; assign: (url: string) => void };
  sessionStorage: {
    getItem: (k: string) => string | null;
    setItem: (k: string, v: string) => void;
    removeItem: (k: string) => void;
  };
  dispatchEvent: (e: Event) => boolean;
};

function makeWindow(pathname: string) {
  const store = new Map<string, string>();
  const dispatched: Array<{ type: string; detail: unknown }> = [];
  const assigned: string[] = [];
  const win: FakeWindow = {
    location: { pathname, assign: (url) => assigned.push(url) },
    sessionStorage: {
      getItem: (k) => (store.has(k) ? store.get(k)! : null),
      setItem: (k, v) => void store.set(k, v),
      removeItem: (k) => void store.delete(k),
    },
    dispatchEvent: (e) => {
      dispatched.push({ type: e.type, detail: (e as CustomEvent).detail });
      return true;
    },
  };
  return { win, store, dispatched, assigned };
}

function withWindow<T>(win: FakeWindow, fn: () => T): T {
  const g = globalThis as { window?: unknown };
  const had = "window" in g;
  const prev = g.window;
  g.window = win;
  try {
    return fn();
  } finally {
    if (had) g.window = prev;
    else delete g.window;
  }
}

describe("pending request typed controls (#5902)", () => {
  it("preserves explicit Build/Explore handoffs and rejects an invalid access mode", () => {
    const { win, store } = makeWindow("/");
    for (const permissionMode of ["read", "full"]) {
      store.set(PENDING_AGENTS_NEW_CHAT_KEY, JSON.stringify({ familiarId: "nova", initialControls: { permissionMode } }));
      assert.equal(withWindow(win, () => readPendingAgentsNewChat())?.initialControls?.permissionMode, permissionMode);
    }
    store.set(PENDING_AGENTS_NEW_CHAT_KEY, JSON.stringify({ familiarId: "nova", initialControls: { permissionMode: "invalid" } }));
    assert.equal(withWindow(win, () => readPendingAgentsNewChat()), null);
  });
  it("accepts active origins and rejects the legacy Flow origin", () => {
    const { win, store } = makeWindow("/");
    store.set(PENDING_AGENTS_NEW_CHAT_KEY, JSON.stringify({ origin: "journal" }));
    assert.equal(withWindow(win, readPendingAgentsNewChat)?.origin, "journal");
    store.set(PENDING_AGENTS_NEW_CHAT_KEY, JSON.stringify({ origin: "flow" }));
    assert.equal(withWindow(win, readPendingAgentsNewChat), null);
  });

  it("round-trips Home Thinking · Speed picks through the persisted request", () => {
    const { win, store } = makeWindow("/");
    store.set(PENDING_AGENTS_NEW_CHAT_KEY, JSON.stringify({
      familiarId: "cody",
      initialPrompt: "start thorough",
      initialControls: { modelOverride: "", modelOverrideScope: "next-message", modelControls: { performance: "thorough" } },
    }));
    const pending = withWindow(win, () => readPendingAgentsNewChat());
    assert.deepEqual(pending?.initialControls?.modelControls, { performance: "thorough" });
  });

  it("keeps a handoff's content key, so a delayed launch is still refused twice", () => {
    const { win, store } = makeWindow("/");
    store.set(PENDING_AGENTS_NEW_CHAT_KEY, JSON.stringify({ familiarId: "echo", initialPrompt: "Handoff", handoffDigest: "d1" }));
    assert.equal(withWindow(win, readPendingAgentsNewChat)?.handoffDigest, "d1");
    store.set(PENDING_AGENTS_NEW_CHAT_KEY, JSON.stringify({ familiarId: "echo", initialPrompt: "Handoff", handoffDigest: 7 }));
    assert.equal(withWindow(win, readPendingAgentsNewChat), null);
  });

  it("rejects a malformed modelControls payload instead of handing it to the chat", () => {
    const { win, store } = makeWindow("/");
    store.set(PENDING_AGENTS_NEW_CHAT_KEY, JSON.stringify({
      familiarId: "cody",
      initialControls: { modelControls: { performance: 3 } },
    }));
    assert.equal(withWindow(win, () => readPendingAgentsNewChat()), null);
  });
});

describe("requestAgentsNewChat", () => {
  it("dispatches the live event on the main workspace page", () => {
    const { win, store, dispatched, assigned } = makeWindow("/");
    withWindow(win, () => requestAgentsNewChat({ familiarId: "cody", initialPrompt: "fix it" }));
    assert.equal(dispatched.length, 1, "one event dispatched");
    assert.equal(dispatched[0].type, AGENTS_NEW_CHAT_EVENT);
    assert.deepEqual(dispatched[0].detail, { familiarId: "cody", initialPrompt: "fix it" });
    assert.equal(assigned.length, 0, "no navigation on the main page");
    assert.equal(store.size, 0, "nothing persisted on the main page");
  });

  it("persists the request and navigates home from a standalone route", () => {
    const { win, store, dispatched, assigned } = makeWindow("/familiars/cody/analytics");
    withWindow(win, () =>
      requestAgentsNewChat({ familiarId: "cody", initialPrompt: "resolve the blocker", origin: "chat" }),
    );
    assert.equal(dispatched.length, 0, "no dead-end dispatch off the main page");
    assert.deepEqual(assigned, ["/"], "navigates to the workspace");
    assert.deepEqual(JSON.parse(store.get(PENDING_AGENTS_NEW_CHAT_KEY)!), {
      familiarId: "cody",
      initialPrompt: "resolve the blocker",
      origin: "chat",
    });
  });

  it("rejects a request when the workspace listener has not mounted", () => {
    const { win } = makeWindow("/");
    assert.equal(withWindow(win, () => requestAgentsNewChat({ familiarId: "cody" })).ok, false);
  });

  it("returns success when the workspace acknowledges the launch", () => {
    const { win } = makeWindow("/");
    win.dispatchEvent = (event) => { event.preventDefault(); return false; };
    assert.deepEqual(withWindow(win, () => requestAgentsNewChat({ familiarId: "cody" })), {
      ok: true, destination: "workspace",
    });
  });

  it("keeps the source page when sessionStorage writes fail", () => {
    const { win, assigned } = makeWindow("/dashboard/familiars/cody/analytics");
    win.sessionStorage.setItem = () => { throw new Error("quota"); };
    assert.equal(withWindow(win, () => requestAgentsNewChat({ familiarId: "cody" })).ok, false);
    assert.deepEqual(assigned, []);
  });
});

describe("consumePendingAgentsNewChat", () => {
  it("returns and clears a pending request", () => {
    const { win, store } = makeWindow("/");
    store.set(PENDING_AGENTS_NEW_CHAT_KEY, JSON.stringify({ familiarId: "cody", initialPrompt: "go" }));
    const got = withWindow(win, () => consumePendingAgentsNewChat());
    assert.deepEqual(got, { familiarId: "cody", initialPrompt: "go" });
    assert.equal(store.has(PENDING_AGENTS_NEW_CHAT_KEY), false, "consumed exactly once");
  });

  describe("independent fix-thread projects", () => {
    it("keeps an explicit project root without resolving a different source", async () => {
      assert.equal(await resolveSourceChatProjectRoot({ projectRoot: "/repo/alpha", sourceSessionId: "old" }), "/repo/alpha");
    });

    it("resolves the source project through the actor-scoped session list", async () => {
      const previous = globalThis.fetch;
      globalThis.fetch = async (url) => {
        assert.equal(new URL(String(url), "http://localhost").searchParams.get("familiarId"), "cody");
        assert.equal(new URL(String(url), "http://localhost").searchParams.get("includeArchived"), "1");
        return Response.json({ ok: true, sessions: [{ id: "source", familiarId: "cody", project_root: "/repo/alpha", archived_at: "2026-09-01" }] });
      };
      try {
        assert.equal(await resolveSourceChatProjectRoot({ familiarId: "cody", sourceSessionId: "source" }), "/repo/alpha");
      } finally {
        globalThis.fetch = previous;
      }
    });

    it("does not substitute the current project for unavailable or wrong-actor source evidence", async () => {
      const previous = globalThis.fetch;
      try {
        for (const sessions of [[], [{ id: "source", familiarId: "nova", project_root: "/repo/alpha" }], [{ id: "source", familiarId: "cody", project_root: null }]]) {
          globalThis.fetch = async () => Response.json({ ok: true, sessions });
          await assert.rejects(resolveSourceChatProjectRoot({ familiarId: "cody", sourceSessionId: "source" }), /source thread's project is unavailable/);
        }
        globalThis.fetch = async () => Response.json({ ok: false }, { status: 503 });
        await assert.rejects(resolveSourceChatProjectRoot({ familiarId: "cody", sourceSessionId: "source" }), /Couldn't load/);
      } finally {
        globalThis.fetch = previous;
      }
    });
  });

  describe("readPendingAgentsNewChat", () => {
    it("retains a valid request until launch or explicit cancellation clears it", () => {
      const { win, store } = makeWindow("/");
      store.set(PENDING_AGENTS_NEW_CHAT_KEY, JSON.stringify({ initialPrompt: "go" }));

      const got = withWindow(win, () => readPendingAgentsNewChat());
      assert.deepEqual(got, { initialPrompt: "go" });
      assert.equal(store.has(PENDING_AGENTS_NEW_CHAT_KEY), true, "read does not discard a deferred launch");

      withWindow(win, () => clearPendingAgentsNewChat());
      assert.equal(store.has(PENDING_AGENTS_NEW_CHAT_KEY), false);
    });
  });

  it("returns null when nothing is pending", () => {
    const { win } = makeWindow("/");
    assert.equal(withWindow(win, () => consumePendingAgentsNewChat()), null);
  });

  it("clears and ignores malformed payloads", () => {
    const { win, store } = makeWindow("/");
    store.set(PENDING_AGENTS_NEW_CHAT_KEY, "{not json");
    assert.equal(withWindow(win, () => consumePendingAgentsNewChat()), null);
    assert.equal(store.has(PENDING_AGENTS_NEW_CHAT_KEY), false, "bad payloads do not wedge future boots");
  });

  it("clears and ignores structurally invalid payloads", () => {
    const { win, store } = makeWindow("/");
    store.set(PENDING_AGENTS_NEW_CHAT_KEY, JSON.stringify({ projectRoot: { path: "/code/cave" } }));
    assert.equal(withWindow(win, () => readPendingAgentsNewChat()), null);
    assert.equal(store.has(PENDING_AGENTS_NEW_CHAT_KEY), false, "invalid field types cannot crash cold boot");
  });

});

describe("announceAgentsNewChatResult", () => {
  it("settles only requests that carry a requestId", async () => {
    const { announceAgentsNewChatResult, AGENTS_NEW_CHAT_RESULT_EVENT } = await import("./agents-new-chat.ts");
    const seen: unknown[] = [];
    const target = new EventTarget();
    const previous = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      dispatchEvent: (event: Event) => {
        seen.push({ type: event.type, detail: (event as CustomEvent).detail });
        return target.dispatchEvent(event);
      },
    };
    try {
      announceAgentsNewChatResult({}, { ok: true });
      announceAgentsNewChatResult({ requestId: "r1" }, { ok: true });
      announceAgentsNewChatResult({ requestId: "r2" }, { ok: false, error: "No access." });
    } finally {
      (globalThis as { window?: unknown }).window = previous;
    }
    assert.deepEqual(seen, [
      { type: AGENTS_NEW_CHAT_RESULT_EVENT, detail: { requestId: "r1", ok: true } },
      { type: AGENTS_NEW_CHAT_RESULT_EVENT, detail: { requestId: "r2", ok: false, error: "No access." } },
    ]);
  });
});
