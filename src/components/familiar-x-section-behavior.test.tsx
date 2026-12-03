// @ts-nocheck
import { createElement } from "react";
import { Switch } from "@opencoven/ui/components/ui/switch";
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from "react-test-renderer";
import { beforeEach, describe, expect, test, vi } from "vitest";

const browserMocks = vi.hoisted(() => ({
  reserve: vi.fn(),
  cancel: vi.fn(),
  open: vi.fn(),
}));
const announce = vi.hoisted(() => vi.fn());

vi.mock("@/lib/tauri-platform", () => ({
  useTauriPlatform: () => "browser",
}));
vi.mock("@/lib/open-system-browser", () => ({
  reserveSystemBrowserWindow: browserMocks.reserve,
  cancelSystemBrowserOpen: browserMocks.cancel,
  openSystemBrowser: browserMocks.open,
}));
vi.mock("@/lib/use-armed-confirm", () => ({
  useArmedConfirm: () => ({
    armed: false,
    trigger: (callback: () => void) => callback(),
  }),
}));
vi.mock("@/components/ui/live-region", () => ({
  useAnnouncer: () => ({ announce }),
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, loading: _loading, ...props }: Record<string, unknown>) =>
    createElement("button", props, children),
}));
vi.mock("@/components/ui/error-state", () => ({
  ErrorState: ({ headline, subtitle }: { headline: string; subtitle: string }) =>
    createElement("div", null, `${headline}: ${subtitle}`),
}));
vi.mock("@/components/ui/skeleton", () => ({
  Skeleton: () => createElement("span"),
  SkeletonGroup: ({ children }: { children: unknown }) =>
    createElement("div", null, children),
}));

import { FamiliarXSection } from "./familiar-x-section";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Deferred<T> = {
  promise: Promise<T>;
  resolve(value: T): void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function jsonResponse(body: unknown, ok = true) {
  return {
    ok,
    json: async () => body,
  };
}

const familiarA = {
  id: "familiar-a",
  display_name: "A",
  xResearchEnabled: false,
  xPublishEnabled: false,
};
const familiarB = {
  id: "familiar-b",
  display_name: "B",
  xResearchEnabled: true,
  xPublishEnabled: false,
};

function button(renderer: ReactTestRenderer, label: string): ReactTestInstance {
  return renderer.root.find(
    (node) => node.type === "button" && node.props["aria-label"] === label,
  );
}

// This renderer has no native inputs. Exercise the same public change event the browser emits.
function changeGrant(renderer: ReactTestRenderer, label: string) {
  const control = renderer.root.find(node => node.type === Switch && node.props["aria-label"] === label);
  control.props.onCheckedChange(!control.props.checked);
}

async function renderWithConnection(familiar: typeof familiarA, connected: boolean) {
  const connection = connected
    ? {
      configured: true,
      connected: true,
      activeFlow: false,
      account: { id: "42", username: "cave", name: "Cave" },
      scopes: ["tweet.read", "users.read", "offline.access"],
    }
    : { configured: true, connected: false, activeFlow: false };
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/x/connection" && !init?.method) {
      return jsonResponse(connection);
    }
    throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
  });
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<FamiliarXSection familiar={familiar} />);
  });
  return renderer;
}

beforeEach(() => {
  const listeners = new Map<string, Set<(event: Event) => void>>();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      location: { hostname: "localhost" },
      addEventListener: vi.fn((type: string, listener: (event: Event) => void) => {
        const handlers = listeners.get(type) ?? new Set();
        handlers.add(listener);
        listeners.set(type, handlers);
      }),
      removeEventListener: vi.fn((type: string, listener: (event: Event) => void) => {
        listeners.get(type)?.delete(listener);
      }),
      dispatchEvent: vi.fn((event: Event) => {
        for (const listener of listeners.get(event.type) ?? []) listener(event);
        return true;
      }),
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    },
  });
  browserMocks.reserve.mockReset();
  browserMocks.cancel.mockReset();
  browserMocks.open.mockReset();
  announce.mockReset();
  browserMocks.reserve.mockReturnValue({
    ok: true,
    kind: "browser",
    popup: { opener: null, closed: false, location: { replace() {} }, close() {} },
  });
  browserMocks.open.mockResolvedValue({ ok: true });
});

describe("FamiliarXSection async ownership", () => {
  test("switching familiars aborts and closes a pending OAuth start without navigating its late result", async () => {
    const renderer = await renderWithConnection(familiarA, false);
    const start = deferred<ReturnType<typeof jsonResponse>>();
    const requests: Array<{ method: string; body?: string; signal?: AbortSignal }> = [];
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url !== "/api/x/oauth/start") throw new Error(`unexpected fetch: ${url}`);
      requests.push({
        method: init?.method ?? "GET",
        body: init?.body as string | undefined,
        signal: init?.signal as AbortSignal | undefined,
      });
      if (init?.method === "POST") return start.promise;
      return jsonResponse({ ok: true });
    });

    await act(async () => {
      renderer.root.findByType("button").props.onClick();
      await Promise.resolve();
    });
    const posted = JSON.parse(requests.find((request) => request.method === "POST")!.body!);

    await act(async () => {
      renderer.update(<FamiliarXSection familiar={familiarB} />);
    });

    expect(requests.find((request) => request.method === "POST")!.signal?.aborted).toBe(true);
    expect(browserMocks.cancel).toHaveBeenCalledTimes(1);
    const cancelled = requests.find((request) => request.method === "DELETE");
    expect(JSON.parse(cancelled!.body!)).toEqual({ flowId: posted.flowId });

    await act(async () => {
      start.resolve(jsonResponse({
        ok: true,
        flowId: posted.flowId,
        authorizationUrl: "https://x.com/i/oauth2/authorize",
      }));
      await start.promise;
      await Promise.resolve();
    });

    expect(browserMocks.open).not.toHaveBeenCalled();
  });

  test("a familiar switch racing OAuth POST completion cleans up only the old returned flow", async () => {
    const renderer = await renderWithConnection(familiarA, false);
    const startA = deferred<ReturnType<typeof jsonResponse>>();
    const startBodies: Array<{ flowId: string }> = [];
    const cancelledFlowIds: string[] = [];
    let connectionPolls = 0;
    const reservationA = {
      ok: true,
      kind: "browser",
      popup: { opener: null, closed: false, location: { replace() {} }, close() {} },
    };
    const reservationB = {
      ok: true,
      kind: "browser",
      popup: { opener: null, closed: false, location: { replace() {} }, close() {} },
    };
    browserMocks.reserve
      .mockReturnValueOnce(reservationA)
      .mockReturnValueOnce(reservationB);
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/oauth/start" && init?.method === "POST") {
        const body = JSON.parse(init.body as string) as { flowId: string };
        startBodies.push(body);
        if (startBodies.length === 1) return startA.promise;
        return jsonResponse({
          ok: true,
          flowId: body.flowId,
          authorizationUrl: "https://x.com/i/oauth2/authorize?flow=new",
        });
      }
      if (url === "/api/x/oauth/start" && init?.method === "DELETE") {
        cancelledFlowIds.push(
          (JSON.parse(init.body as string) as { flowId: string }).flowId,
        );
        return jsonResponse({ ok: true });
      }
      if (url === "/api/x/connection" && !init?.method) {
        connectionPolls += 1;
        return jsonResponse({
          configured: true,
          connected: false,
          activeFlow: true,
          oauthFlowId: startBodies[1].flowId,
          oauthOutcome: "pending",
        });
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    await act(async () => {
      renderer.root.findByType("button").props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      renderer.update(<FamiliarXSection familiar={familiarB} />);
    });
    await act(async () => {
      renderer.root.findByType("button").props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    const oldFlowId = startBodies[0].flowId;
    const newFlowId = startBodies[1].flowId;
    const pollsBeforeOldCompletion = connectionPolls;
    await act(async () => {
      startA.resolve(jsonResponse({
        ok: true,
        flowId: oldFlowId,
        authorizationUrl: "https://x.com/i/oauth2/authorize?flow=old",
      }));
      await startA.promise;
      await Promise.resolve();
    });

    expect(browserMocks.cancel).toHaveBeenCalledWith(reservationA);
    expect(browserMocks.cancel).not.toHaveBeenCalledWith(reservationB);
    expect(cancelledFlowIds.filter((flowId) => flowId === oldFlowId)).toHaveLength(2);
    expect(cancelledFlowIds).not.toContain(newFlowId);
    expect(browserMocks.open).toHaveBeenCalledTimes(1);
    expect(browserMocks.open).toHaveBeenCalledWith(
      "https://x.com/i/oauth2/authorize?flow=new",
      reservationB,
    );
    expect(connectionPolls).toBe(pollsBeforeOldCompletion);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith("X authorization opened in the system browser.");
    expect(JSON.stringify(renderer.toJSON())).toContain("Waiting for authorization");

    await act(async () => {
      renderer.unmount();
    });
  });

  test("switching familiars after browser handoff closes the active OAuth reservation", async () => {
    const reservation = {
      ok: true,
      kind: "browser",
      popup: { opener: null, closed: false, location: { replace() {} }, close() {} },
    };
    browserMocks.reserve.mockReturnValue(reservation);
    const renderer = await renderWithConnection(familiarA, false);
    let flowId = "";
    const cancelledFlowIds: string[] = [];
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/oauth/start" && init?.method === "POST") {
        flowId = (JSON.parse(init.body as string) as { flowId: string }).flowId;
        return jsonResponse({
          ok: true,
          flowId,
          authorizationUrl: "https://x.com/i/oauth2/authorize",
        });
      }
      if (url === "/api/x/oauth/start" && init?.method === "DELETE") {
        cancelledFlowIds.push(
          (JSON.parse(init.body as string) as { flowId: string }).flowId,
        );
        return jsonResponse({ ok: true });
      }
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: false,
          activeFlow: true,
          oauthFlowId: flowId,
          oauthOutcome: "pending",
        });
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    await act(async () => {
      renderer.root.findByType("button").props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(browserMocks.open).toHaveBeenCalledWith(
      "https://x.com/i/oauth2/authorize",
      reservation,
    );

    await act(async () => {
      renderer.update(<FamiliarXSection familiar={familiarB} />);
    });

    expect(browserMocks.cancel).toHaveBeenCalledWith(reservation);
    expect(cancelledFlowIds).toContain(flowId);
  });

  test("unmounting after browser handoff closes the active OAuth reservation", async () => {
    const reservation = {
      ok: true,
      kind: "browser",
      popup: { opener: null, closed: false, location: { replace() {} }, close() {} },
    };
    browserMocks.reserve.mockReturnValue(reservation);
    const renderer = await renderWithConnection(familiarA, false);
    let flowId = "";
    const cancellations: Array<{ flowId: string; keepalive?: boolean }> = [];
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/oauth/start" && init?.method === "POST") {
        flowId = (JSON.parse(init.body as string) as { flowId: string }).flowId;
        return jsonResponse({
          ok: true,
          flowId,
          authorizationUrl: "https://x.com/i/oauth2/authorize",
        });
      }
      if (url === "/api/x/oauth/start" && init?.method === "DELETE") {
        cancellations.push({
          flowId: (JSON.parse(init.body as string) as { flowId: string }).flowId,
          keepalive: init.keepalive,
        });
        return jsonResponse({ ok: true });
      }
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: false,
          activeFlow: true,
          oauthFlowId: flowId,
          oauthOutcome: "pending",
        });
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    await act(async () => {
      renderer.root.findByType("button").props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      renderer.unmount();
    });

    expect(browserMocks.cancel).toHaveBeenCalledWith(reservation);
    expect(cancellations).toContainEqual({ flowId, keepalive: true });
  });

  test("pagehide cancels the exact owned flow with keepalive and closes its popup without waiting for unmount", async () => {
    const reservation = {
      ok: true,
      kind: "browser",
      popup: { opener: null, closed: false, location: { replace() {} }, close() {} },
    };
    browserMocks.reserve.mockReturnValue(reservation);
    const renderer = await renderWithConnection(familiarA, false);
    let timeoutCallback: (() => void) | undefined;
    window.setInterval = vi.fn(() => 1);
    window.clearInterval = vi.fn();
    window.setTimeout = vi.fn((callback: () => void) => {
      timeoutCallback = callback;
      return 2;
    });
    window.clearTimeout = vi.fn();
    let flowId = "";
    const cancellations: Array<{ flowId: string; keepalive?: boolean }> = [];
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/oauth/start" && init?.method === "POST") {
        flowId = (JSON.parse(init.body as string) as { flowId: string }).flowId;
        return jsonResponse({
          ok: true,
          flowId,
          authorizationUrl: "https://x.com/i/oauth2/authorize",
        });
      }
      if (url === "/api/x/oauth/start" && init?.method === "DELETE") {
        cancellations.push({
          flowId: (JSON.parse(init.body as string) as { flowId: string }).flowId,
          keepalive: init.keepalive,
        });
        return jsonResponse({ ok: true });
      }
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: false,
          activeFlow: true,
          oauthFlowId: flowId,
          oauthOutcome: "pending",
        });
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    await act(async () => {
      renderer.root.findByType("button").props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    window.dispatchEvent(new Event("pagehide"));

    expect(browserMocks.cancel).toHaveBeenCalledTimes(1);
    expect(browserMocks.cancel).toHaveBeenCalledWith(reservation);
    expect(cancellations).toEqual([{ flowId, keepalive: true }]);
    expect(window.removeEventListener).toHaveBeenCalledWith(
      "pagehide",
      expect.any(Function),
    );

    window.dispatchEvent(new Event("pagehide"));
    await act(async () => {
      timeoutCallback!();
      await Promise.resolve();
    });

    expect(browserMocks.cancel).toHaveBeenCalledTimes(1);
    expect(cancellations).toEqual([{ flowId, keepalive: true }]);

    await act(async () => {
      renderer.unmount();
    });

    expect(browserMocks.cancel).toHaveBeenCalledTimes(1);
    expect(cancellations).toEqual([{ flowId, keepalive: true }]);
  });

  test("pagehide cleanup is installed synchronously before the OAuth start request settles", async () => {
    const reservation = {
      ok: true,
      kind: "browser",
      popup: { opener: null, closed: false, location: { replace() {} }, close() {} },
    };
    browserMocks.reserve.mockReturnValue(reservation);
    const renderer = await renderWithConnection(familiarA, false);
    const start = deferred<ReturnType<typeof jsonResponse>>();
    let flowId = "";
    const cancellations: Array<{ flowId: string; keepalive?: boolean }> = [];
    globalThis.fetch = vi.fn((url: string, init?: RequestInit) => {
      if (url === "/api/x/oauth/start" && init?.method === "POST") {
        flowId = (JSON.parse(init.body as string) as { flowId: string }).flowId;
        return start.promise;
      }
      if (url === "/api/x/oauth/start" && init?.method === "DELETE") {
        cancellations.push({
          flowId: (JSON.parse(init.body as string) as { flowId: string }).flowId,
          keepalive: init.keepalive,
        });
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    await act(async () => {
      renderer.root.findByType("button").props.onClick();
      window.dispatchEvent(new Event("pagehide"));
      await Promise.resolve();
    });

    expect(browserMocks.cancel).toHaveBeenCalledWith(reservation);
    expect(cancellations).toEqual([{ flowId, keepalive: true }]);

    await act(async () => {
      start.resolve(jsonResponse({
        ok: true,
        flowId,
        authorizationUrl: "https://x.com/i/oauth2/authorize",
      }));
      await start.promise;
      await Promise.resolve();
    });

    expect(browserMocks.open).not.toHaveBeenCalled();
    expect(cancellations).toEqual([{ flowId, keepalive: true }]);
  });

  test("pagehide is not registered without an owned OAuth attempt or a successful reservation", async () => {
    const renderer = await renderWithConnection(familiarA, false);

    expect(window.addEventListener).not.toHaveBeenCalledWith(
      "pagehide",
      expect.any(Function),
    );

    browserMocks.reserve.mockReturnValue({
      ok: false,
      error: "Allow pop-ups for localhost, then try connecting X again.",
    });
    await act(async () => {
      renderer.root.findByType("button").props.onClick();
      await Promise.resolve();
    });

    expect(window.addEventListener).not.toHaveBeenCalledWith(
      "pagehide",
      expect.any(Function),
    );

    await act(async () => {
      renderer.unmount();
    });
  });

  test("an owned OAuth attempt cannot start a duplicate connection while polling", async () => {
    const renderer = await renderWithConnection(familiarA, false);
    let flowId = "";
    let oauthStarts = 0;
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/oauth/start" && init?.method === "POST") {
        oauthStarts += 1;
        flowId = (JSON.parse(init.body as string) as { flowId: string }).flowId;
        return jsonResponse({
          ok: true,
          flowId,
          authorizationUrl: "https://x.com/i/oauth2/authorize",
        });
      }
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: false,
          activeFlow: true,
          oauthFlowId: flowId,
          oauthOutcome: "pending",
        });
      }
      if (url === "/api/x/oauth/start" && init?.method === "DELETE") {
        return jsonResponse({ ok: true });
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    await act(async () => {
      renderer.root.findByType("button").props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    const connect = renderer.root.find(
      (node) => node.type === "button" && node.children.includes("Connect X"),
    );
    expect(connect.props.disabled).toBe(true);

    await act(async () => {
      connect.props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(oauthStarts).toBe(1);
  });

  test("an inherited active flow shows recovery without starting OAuth polling", async () => {
    const inheritedFlowId = "I".repeat(43);
    window.setInterval = vi.fn(() => 1);
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: false,
          activeFlow: true,
          oauthFlowId: inheritedFlowId,
          oauthOutcome: "pending",
        });
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<FamiliarXSection familiar={familiarA} />);
    });

    expect(JSON.stringify(renderer.toJSON())).toContain(
      "An X connection attempt is still active.",
    );
    expect(button(renderer, "Cancel connection attempt")).toBeDefined();
    expect(window.setInterval).not.toHaveBeenCalled();
  });

  test("recovery cancels the exact inherited flow and makes reconnect available", async () => {
    const inheritedFlowId = "R".repeat(43);
    const cancellations: Array<{ flowId: string; keepalive?: boolean }> = [];
    let connectionReads = 0;
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/connection" && !init?.method) {
        connectionReads += 1;
        return jsonResponse(
          connectionReads === 1
            ? {
              configured: true,
              connected: false,
              activeFlow: true,
              oauthFlowId: inheritedFlowId,
              oauthOutcome: "pending",
            }
            : {
              configured: true,
              connected: false,
              activeFlow: false,
              oauthFlowId: inheritedFlowId,
              oauthOutcome: "failed",
            },
        );
      }
      if (url === "/api/x/oauth/start" && init?.method === "DELETE") {
        cancellations.push({
          flowId: (JSON.parse(init.body as string) as { flowId: string }).flowId,
          keepalive: init.keepalive,
        });
        return jsonResponse({ ok: true, cancelled: true });
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<FamiliarXSection familiar={familiarA} />);
    });
    await act(async () => {
      button(renderer, "Cancel connection attempt").props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(cancellations).toEqual([
      { flowId: inheritedFlowId, keepalive: undefined },
    ]);
    expect(connectionReads).toBe(2);
    expect(JSON.stringify(renderer.toJSON())).not.toContain(
      "An X connection attempt is still active.",
    );
    expect(renderer.root.findByType("button").children).toContain("Connect X");
  });

  test("a connected account can cancel an inherited flow without disconnecting and then upgrade publishing scope", async () => {
    const inheritedFlowId = "C".repeat(43);
    const cancellations: string[] = [];
    const connectionDeletes: RequestInit[] = [];
    const oauthStarts: Array<{ capability: string; flowId: string }> = [];
    let connectionReads = 0;
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/connection" && !init?.method) {
        connectionReads += 1;
        return jsonResponse({
          configured: true,
          connected: true,
          activeFlow: connectionReads === 1,
          oauthFlowId: inheritedFlowId,
          oauthOutcome: connectionReads === 1 ? "pending" : "failed",
          account: { id: "42", username: "cave", name: "Cave" },
          scopes: ["tweet.read", "users.read", "offline.access"],
        });
      }
      if (url === "/api/x/connection" && init?.method === "DELETE") {
        connectionDeletes.push(init);
        return jsonResponse({ ok: true });
      }
      if (url === "/api/x/oauth/start" && init?.method === "DELETE") {
        cancellations.push(
          (JSON.parse(init.body as string) as { flowId: string }).flowId,
        );
        return jsonResponse({ ok: true, cancelled: true });
      }
      if (url === "/api/x/oauth/start" && init?.method === "POST") {
        const body = JSON.parse(init.body as string) as {
          capability: string;
          flowId: string;
        };
        oauthStarts.push(body);
        return jsonResponse({ ok: false, error: "stop after proving upgrade" }, false);
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<FamiliarXSection familiar={familiarA} />);
    });

    expect(JSON.stringify(renderer.toJSON())).toContain(
      "An X connection attempt is still active.",
    );
    expect(
      renderer.root.findByProps({
        className: "familiar-x-section__account-name",
      }).children.join(""),
    ).toBe("Cave · @cave");
    expect(
      renderer.root.find(
        (node) => node.type === "button" && node.children.includes("Reconnect"),
      ).props.disabled,
    ).toBe(true);
    expect(button(renderer, "Allow X publishing for A").props.disabled).toBe(true);

    await act(async () => {
      button(renderer, "Cancel connection attempt").props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(cancellations).toEqual([inheritedFlowId]);
    expect(connectionDeletes).toEqual([]);
    expect(connectionReads).toBe(2);
    expect(JSON.stringify(renderer.toJSON())).not.toContain(
      "An X connection attempt is still active.",
    );
    expect(
      renderer.root.findByProps({
        className: "familiar-x-section__account-name",
      }).children.join(""),
    ).toBe("Cave · @cave");
    const reconnect = renderer.root.find(
      (node) => node.type === "button" && node.children.includes("Reconnect"),
    );
    expect(reconnect.props.disabled).toBe(false);

    await act(async () => {
      changeGrant(renderer, "Allow X publishing for A");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(oauthStarts).toHaveLength(1);
    expect(oauthStarts[0].capability).toBe("publish");
    expect(connectionDeletes).toEqual([]);
  });

  test("disconnecting disables reconnect and both grants and their handlers cannot start OAuth or patch config", async () => {
    const disconnectRequest = deferred<ReturnType<typeof jsonResponse>>();
    let oauthStarts = 0;
    let configPatches = 0;
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: true,
          activeFlow: false,
          account: { id: "42", username: "cave", name: "Cave" },
          scopes: ["tweet.read", "users.read", "offline.access"],
        });
      }
      if (url === "/api/x/connection" && init?.method === "DELETE") {
        return disconnectRequest.promise;
      }
      if (url === "/api/x/oauth/start" && init?.method === "POST") {
        oauthStarts += 1;
        return jsonResponse({ ok: false }, false);
      }
      if (url === "/api/config" && init?.method === "PATCH") {
        configPatches += 1;
        return jsonResponse({ ok: true });
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<FamiliarXSection familiar={familiarA} />);
    });
    const disconnect = renderer.root.find(
      (node) => node.type === "button" && node.children.includes("Disconnect"),
    );

    await act(async () => {
      disconnect.props.onClick();
      await Promise.resolve();
    });

    const reconnect = renderer.root.find(
      (node) => node.type === "button" && node.children.includes("Reconnect"),
    );
    const research = button(renderer, "Allow X research for A");
    const publishing = button(renderer, "Allow X publishing for A");
    expect(reconnect.props.disabled).toBe(true);
    expect(research.props.disabled).toBe(true);
    expect(publishing.props.disabled).toBe(true);

    await act(async () => {
      reconnect.props.onClick();
      changeGrant(renderer, "Allow X research for A");
      changeGrant(renderer, "Allow X publishing for A");
      await Promise.resolve();
    });

    expect(oauthStarts).toBe(0);
    expect(configPatches).toBe(0);

    await act(async () => {
      disconnectRequest.resolve(jsonResponse({ ok: true }));
      await disconnectRequest.promise;
      await Promise.resolve();
    });
  });

  test("disconnecting disables inherited-flow cancellation and its handler cannot cancel the flow", async () => {
    const inheritedFlowId = "D".repeat(43);
    const disconnectRequest = deferred<ReturnType<typeof jsonResponse>>();
    let flowCancellations = 0;
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: true,
          activeFlow: true,
          oauthFlowId: inheritedFlowId,
          oauthOutcome: "pending",
          account: { id: "42", username: "cave", name: "Cave" },
          scopes: ["tweet.read", "users.read", "offline.access"],
        });
      }
      if (url === "/api/x/connection" && init?.method === "DELETE") {
        return disconnectRequest.promise;
      }
      if (url === "/api/x/oauth/start" && init?.method === "DELETE") {
        flowCancellations += 1;
        return jsonResponse({ ok: true, cancelled: true });
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<FamiliarXSection familiar={familiarA} />);
    });
    const disconnect = renderer.root.find(
      (node) => node.type === "button" && node.children.includes("Disconnect"),
    );

    await act(async () => {
      disconnect.props.onClick();
      await Promise.resolve();
    });

    const cancel = button(renderer, "Cancel connection attempt");
    expect(cancel.props.disabled).toBe(true);
    await act(async () => {
      cancel.props.onClick();
      await Promise.resolve();
    });
    expect(flowCancellations).toBe(0);

    await act(async () => {
      disconnectRequest.resolve(jsonResponse({ ok: true }));
      await disconnectRequest.promise;
      await Promise.resolve();
    });
  });

  test("disconnect completion cannot clear a newer OAuth attempt that finishes starting after it", async () => {
    const oauthStart = deferred<ReturnType<typeof jsonResponse>>();
    const browserOpen = deferred<{ ok: true }>();
    const disconnectRequest = deferred<ReturnType<typeof jsonResponse>>();
    let flowId = "";
    browserMocks.open.mockReturnValue(browserOpen.promise);
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: true,
          activeFlow: flowId.length > 0,
          oauthFlowId: flowId || undefined,
          oauthOutcome: flowId ? "pending" : undefined,
          account: { id: "42", username: "cave", name: "Cave" },
          scopes: ["tweet.read", "users.read", "offline.access"],
        });
      }
      if (url === "/api/x/oauth/start" && init?.method === "POST") {
        flowId = (JSON.parse(init.body as string) as { flowId: string }).flowId;
        return oauthStart.promise;
      }
      if (url === "/api/x/oauth/start" && init?.method === "DELETE") {
        return jsonResponse({ ok: true });
      }
      if (url === "/api/x/connection" && init?.method === "DELETE") {
        return disconnectRequest.promise;
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<FamiliarXSection familiar={familiarA} />);
    });
    const reconnect = renderer.root.find(
      (node) => node.type === "button" && node.children.includes("Reconnect"),
    );
    const disconnect = renderer.root.find(
      (node) => node.type === "button" && node.children.includes("Disconnect"),
    );

    await act(async () => {
      reconnect.props.onClick();
      disconnect.props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      oauthStart.resolve(jsonResponse({
        ok: true,
        flowId,
        authorizationUrl: "https://x.com/i/oauth2/authorize",
      }));
      await oauthStart.promise;
      await Promise.resolve();
    });
    await act(async () => {
      disconnectRequest.resolve(jsonResponse({ ok: true }));
      await disconnectRequest.promise;
      await Promise.resolve();
    });
    await act(async () => {
      browserOpen.resolve({ ok: true });
      await browserOpen.promise;
      await Promise.resolve();
    });

    expect(JSON.stringify(renderer.toJSON())).toContain("Waiting for authorization");
    expect(
      renderer.root.findByProps({
        className: "familiar-x-section__account-name",
      }).children.join(""),
    ).toBe("Cave · @cave");
    expect(announce).not.toHaveBeenCalledWith("X disconnected.");

    await act(async () => {
      renderer.unmount();
    });
  });

  test("disconnect failure cannot surface over a newer OAuth attempt that finishes starting after it", async () => {
    const oauthStart = deferred<ReturnType<typeof jsonResponse>>();
    const browserOpen = deferred<{ ok: true }>();
    const disconnectRequest = deferred<ReturnType<typeof jsonResponse>>();
    let flowId = "";
    browserMocks.open.mockReturnValue(browserOpen.promise);
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: true,
          activeFlow: flowId.length > 0,
          oauthFlowId: flowId || undefined,
          oauthOutcome: flowId ? "pending" : undefined,
          account: { id: "42", username: "cave", name: "Cave" },
          scopes: ["tweet.read", "users.read", "offline.access"],
        });
      }
      if (url === "/api/x/oauth/start" && init?.method === "POST") {
        flowId = (JSON.parse(init.body as string) as { flowId: string }).flowId;
        return oauthStart.promise;
      }
      if (url === "/api/x/oauth/start" && init?.method === "DELETE") {
        return jsonResponse({ ok: true });
      }
      if (url === "/api/x/connection" && init?.method === "DELETE") {
        return disconnectRequest.promise;
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<FamiliarXSection familiar={familiarA} />);
    });
    const reconnect = renderer.root.find(
      (node) => node.type === "button" && node.children.includes("Reconnect"),
    );
    const disconnect = renderer.root.find(
      (node) => node.type === "button" && node.children.includes("Disconnect"),
    );

    await act(async () => {
      reconnect.props.onClick();
      disconnect.props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      oauthStart.resolve(jsonResponse({
        ok: true,
        flowId,
        authorizationUrl: "https://x.com/i/oauth2/authorize",
      }));
      await oauthStart.promise;
      await Promise.resolve();
    });
    await act(async () => {
      disconnectRequest.resolve(jsonResponse({ ok: false }, false));
      await disconnectRequest.promise;
      await Promise.resolve();
    });
    await act(async () => {
      browserOpen.resolve({ ok: true });
      await browserOpen.promise;
      await Promise.resolve();
    });

    expect(JSON.stringify(renderer.toJSON())).toContain("Waiting for authorization");
    expect(JSON.stringify(renderer.toJSON())).not.toContain("Couldn't disconnect X.");

    await act(async () => {
      renderer.unmount();
    });
  });

  test("disconnect started during browser handoff cannot clear the OAuth attempt committed afterward", async () => {
    const browserOpen = deferred<{ ok: true }>();
    const disconnectRequest = deferred<ReturnType<typeof jsonResponse>>();
    let flowId = "";
    browserMocks.open.mockReturnValue(browserOpen.promise);
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: true,
          activeFlow: flowId.length > 0,
          oauthFlowId: flowId || undefined,
          oauthOutcome: flowId ? "pending" : undefined,
          account: { id: "42", username: "cave", name: "Cave" },
          scopes: ["tweet.read", "users.read", "offline.access"],
        });
      }
      if (url === "/api/x/oauth/start" && init?.method === "POST") {
        flowId = (JSON.parse(init.body as string) as { flowId: string }).flowId;
        return jsonResponse({
          ok: true,
          flowId,
          authorizationUrl: "https://x.com/i/oauth2/authorize",
        });
      }
      if (url === "/api/x/oauth/start" && init?.method === "DELETE") {
        return jsonResponse({ ok: true });
      }
      if (url === "/api/x/connection" && init?.method === "DELETE") {
        return disconnectRequest.promise;
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<FamiliarXSection familiar={familiarA} />);
    });
    const reconnect = renderer.root.find(
      (node) => node.type === "button" && node.children.includes("Reconnect"),
    );
    const disconnect = renderer.root.find(
      (node) => node.type === "button" && node.children.includes("Disconnect"),
    );

    await act(async () => {
      reconnect.props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      disconnect.props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      browserOpen.resolve({ ok: true });
      await browserOpen.promise;
      await Promise.resolve();
    });
    await act(async () => {
      disconnectRequest.resolve(jsonResponse({ ok: true }));
      await disconnectRequest.promise;
      await Promise.resolve();
    });

    expect(JSON.stringify(renderer.toJSON())).toContain("Waiting for authorization");
    expect(announce).not.toHaveBeenCalledWith("X disconnected.");

    await act(async () => {
      renderer.unmount();
    });
  });

  test("a successful global disconnect still updates connection state after switching familiars", async () => {
    const disconnectRequest = deferred<ReturnType<typeof jsonResponse>>();
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: true,
          activeFlow: false,
          account: { id: "42", username: "cave", name: "Cave" },
          scopes: ["tweet.read", "users.read", "offline.access"],
        });
      }
      if (url === "/api/x/connection" && init?.method === "DELETE") {
        return disconnectRequest.promise;
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<FamiliarXSection familiar={familiarA} />);
    });
    const disconnect = renderer.root.find(
      (node) => node.type === "button" && node.children.includes("Disconnect"),
    );

    await act(async () => {
      disconnect.props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      renderer.update(<FamiliarXSection familiar={familiarB} />);
    });
    await act(async () => {
      disconnectRequest.resolve(jsonResponse({ ok: true }));
      await disconnectRequest.promise;
      await Promise.resolve();
    });

    expect(renderer.root.find(
      (node) => node.type === "button" && node.children.includes("Connect X"),
    )).toBeDefined();
    expect(JSON.stringify(renderer.toJSON())).not.toContain("Cave · @cave");
  });

  test("an inherited-flow cancellation from the old familiar cannot surface an error on the new familiar", async () => {
    const inheritedFlowId = "S".repeat(43);
    const cancellation = deferred<ReturnType<typeof jsonResponse>>();
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: false,
          activeFlow: true,
          oauthFlowId: inheritedFlowId,
          oauthOutcome: "pending",
        });
      }
      if (url === "/api/x/oauth/start" && init?.method === "DELETE") {
        return cancellation.promise;
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(<FamiliarXSection familiar={familiarA} />);
    });
    await act(async () => {
      button(renderer, "Cancel connection attempt").props.onClick();
      await Promise.resolve();
    });
    await act(async () => {
      renderer.update(<FamiliarXSection familiar={familiarB} />);
    });
    await act(async () => {
      cancellation.resolve(jsonResponse({ ok: false }, false));
      await cancellation.promise;
      await Promise.resolve();
    });

    expect(JSON.stringify(renderer.toJSON())).not.toContain(
      "Couldn't cancel the X connection attempt.",
    );
  });

  test("OAuth polling timeout closes the active browser reservation", async () => {
    const reservation = {
      ok: true,
      kind: "browser",
      popup: { opener: null, closed: false, location: { replace() {} }, close() {} },
    };
    browserMocks.reserve.mockReturnValue(reservation);
    const renderer = await renderWithConnection(familiarA, false);
    let timeoutCallback: (() => void) | undefined;
    window.setInterval = vi.fn(() => 1);
    window.clearInterval = vi.fn();
    window.setTimeout = vi.fn((callback: () => void) => {
      timeoutCallback = callback;
      return 2;
    });
    window.clearTimeout = vi.fn();
    let flowId = "";
    const cancelledFlowIds: string[] = [];
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/oauth/start" && init?.method === "POST") {
        flowId = (JSON.parse(init.body as string) as { flowId: string }).flowId;
        return jsonResponse({
          ok: true,
          flowId,
          authorizationUrl: "https://x.com/i/oauth2/authorize",
        });
      }
      if (url === "/api/x/oauth/start" && init?.method === "DELETE") {
        cancelledFlowIds.push(
          (JSON.parse(init.body as string) as { flowId: string }).flowId,
        );
        return jsonResponse({ ok: true });
      }
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: false,
          activeFlow: true,
          oauthFlowId: flowId,
          oauthOutcome: "pending",
        });
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    await act(async () => {
      renderer.root.findByType("button").props.onClick();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(timeoutCallback).toBeTypeOf("function");

    await act(async () => {
      timeoutCallback!();
      await Promise.resolve();
    });

    expect(browserMocks.cancel).toHaveBeenCalledWith(reservation);
    expect(cancelledFlowIds).toContain(flowId);
    expect(JSON.stringify(renderer.toJSON())).toContain("X authorization timed out");
  });

  test("OAuth callback failure closes the active browser reservation", async () => {
    const reservation = {
      ok: true,
      kind: "browser",
      popup: { opener: null, closed: false, location: { replace() {} }, close() {} },
    };
    browserMocks.reserve.mockReturnValue(reservation);
    const renderer = await renderWithConnection(familiarA, false);
    let flowId = "";
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/oauth/start" && init?.method === "POST") {
        flowId = (JSON.parse(init.body as string) as { flowId: string }).flowId;
        return jsonResponse({
          ok: true,
          flowId,
          authorizationUrl: "https://x.com/i/oauth2/authorize",
        });
      }
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: false,
          activeFlow: false,
          oauthFlowId: flowId,
          oauthOutcome: "failed",
        });
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    await act(async () => {
      renderer.root.findByType("button").props.onClick();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(browserMocks.cancel).toHaveBeenCalledWith(reservation);
    expect(JSON.stringify(renderer.toJSON())).toContain("X authorization failed");
  });

  test("successful OAuth callback leaves the navigated X tab to close itself", async () => {
    const reservation = {
      ok: true,
      kind: "browser",
      popup: { opener: null, closed: false, location: { replace() {} }, close() {} },
    };
    browserMocks.reserve.mockReturnValue(reservation);
    const renderer = await renderWithConnection(familiarA, false);
    let flowId = "";
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/x/oauth/start" && init?.method === "POST") {
        flowId = (JSON.parse(init.body as string) as { flowId: string }).flowId;
        return jsonResponse({
          ok: true,
          flowId,
          authorizationUrl: "https://x.com/i/oauth2/authorize",
        });
      }
      if (url === "/api/x/connection" && !init?.method) {
        return jsonResponse({
          configured: true,
          connected: true,
          activeFlow: false,
          oauthFlowId: flowId,
          oauthOutcome: "succeeded",
          account: { id: "42", username: "cave", name: "Cave" },
          scopes: ["tweet.read", "users.read", "offline.access"],
        });
      }
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    await act(async () => {
      renderer.root.findByType("button").props.onClick();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      renderer.unmount();
    });

    expect(browserMocks.open).toHaveBeenCalledWith(
      "https://x.com/i/oauth2/authorize",
      reservation,
    );
    expect(browserMocks.cancel).not.toHaveBeenCalledWith(reservation);
  });

  test("a failed grant save from the old familiar cannot roll back the new familiar", async () => {
    const renderer = await renderWithConnection(familiarA, true);
    const save = deferred<ReturnType<typeof jsonResponse>>();
    globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/config" && init?.method === "PATCH") return save.promise;
      throw new Error(`unexpected fetch: ${url} ${init?.method ?? "GET"}`);
    });

    await act(async () => {
      changeGrant(renderer, "Allow X research for A");
      await Promise.resolve();
    });
    expect(button(renderer, "Allow X research for A").props["aria-checked"]).toBe(true);

    await act(async () => {
      renderer.update(<FamiliarXSection familiar={familiarB} />);
    });
    expect(button(renderer, "Allow X research for B").props["aria-checked"]).toBe(true);

    await act(async () => {
      save.resolve(jsonResponse({ ok: false }, false));
      await save.promise;
      await Promise.resolve();
    });

    expect(button(renderer, "Allow X research for B").props["aria-checked"]).toBe(true);
    expect(JSON.stringify(renderer.toJSON())).not.toContain("Couldn't save X research.");
  });
});

test.each([false, true])("connection repair preserves publishing scope when grant is already enabled (connected=%s)", async (connected) => {
  const starts: Array<Record<string, unknown>> = [];
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/x/connection" && !init?.method) return jsonResponse(connected
      ? { configured: true, connected: true, activeFlow: false, account: { id: "42", username: "cave", name: "Cave" }, scopes: ["tweet.read", "users.read", "offline.access"] }
      : { configured: true, connected: false, activeFlow: false });
    if (url === "/api/x/oauth/start" && init?.method === "POST") {
      starts.push(JSON.parse(String(init.body)));
      return jsonResponse({ ok: false, error: "Stop after checking requested scopes" }, false);
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<FamiliarXSection familiar={{ ...familiarA, xPublishEnabled: true }} />); });
  const action = renderer.root.find(node => node.type === "button" && node.children.includes(connected ? "Reconnect" : "Connect X"));
  await act(async () => { await action.props.onClick(); });
  expect(starts).toHaveLength(1);
  expect(starts[0].capability).toBe("publish");
  expect(browserMocks.open).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});
