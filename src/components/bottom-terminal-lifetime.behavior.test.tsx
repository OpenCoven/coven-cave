import type { ComponentProps, ReactElement, ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi, type Mock } from "vitest";
import { BottomTerminal, terminalThreadMounted } from "./bottom-terminal";
import { HarnessAuthTerminal } from "./harness-auth-terminal";
import type { HarnessAuthFailure } from "@/lib/harness-failure";

type Bridge = {
  write: Mock<(data: Uint8Array) => void>;
  reconnect: Mock<() => Promise<void>>;
  closeHandler: (code: number, reason: string) => void;
};

const fixture = vi.hoisted(() => ({ platform: "desktop", start: null as Promise<void> | null, bridges: [] as Bridge[], stop: vi.fn(), invoke: vi.fn(), announce: vi.fn(), listeners: {} as Record<string, (event: unknown) => void> }));
vi.mock("@/lib/tauri-platform", () => ({ useTauriPlatform: () => fixture.platform }));
vi.mock("@/lib/use-viewport", () => ({ useIsCoarsePointer: () => false }));
vi.mock("@/lib/use-prefers-reduced-motion", () => ({ usePrefersReducedMotion: () => true }));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce: fixture.announce }) }));
vi.mock("@/components/ui/modal", () => ({ Modal: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/ui/button", () => ({ Button: ({ size, ...props }: ComponentProps<"button"> & { size?: string }) => <button {...props} /> }));
vi.mock("@/components/terminal-key-bar", () => ({ TerminalKeyBar: () => null }));
vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => fixture.invoke(...args) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async (event: string, handler: (event: unknown) => void) => { fixture.listeners[event] = handler; return () => {}; } }));
vi.mock("@xterm/xterm", () => ({ Terminal: class {
  cols = 80; rows = 24; options = {}; element = {};
  loadAddon() {} attachCustomKeyEventHandler() {} open() {} write() {} focus() {} dispose() {} reset() {}
  onData() { return { dispose() {} }; }
} }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class {} }));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: class { onDidChangeResults() {} clearDecorations() {} } }));
vi.mock("@/lib/pty-ws-bridge", () => ({ PtyWsBridge: class {
  disposed = false;
  isOpen = true;
  write: Bridge["write"] = vi.fn();
  reconnect: Bridge["reconnect"] = vi.fn(async () => {});
  closeHandler!: Bridge["closeHandler"];
  constructor() { fixture.bridges.push(this); }
  onData() {} onReplayReset() {} onExit() {} resize() {}
  onClose(handler: Bridge["closeHandler"]) { this.closeHandler = handler; }
  dispose() { this.disposed = true; }
  connect(id: string) { fixture.invoke("connect", id); return fixture.start; }
  kill() {
    // Closing the socket before its handshake settles cannot deliver a kill.
    if (!this.disposed) fixture.stop();
    this.dispose();
  }
} }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let renderer: ReactTestRenderer | undefined;
let resolveStart: (value: void | PromiseLike<void>) => void;
beforeEach(() => {
  fixture.bridges = [];
  fixture.stop.mockClear();
  fixture.invoke.mockReset();
  fixture.start = new Promise<void>((resolve) => { resolveStart = resolve; });
  fixture.invoke.mockImplementation((command) => {
    if (command === "pty_diagnose") return Promise.reject(new Error("diagnostic echo missing"));
    if (command === "pty_list") return Promise.resolve([]);
    if (command === "pty_start") return fixture.start;
    if (command === "pty_stop") fixture.stop();
    return Promise.resolve();
  });
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {}, setTimeout: (run: () => void, ms?: number) => setTimeout(run, ms), clearTimeout: (id?: number) => clearTimeout(id), addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("document", { hidden: false, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});

test("desktop starts the real shell without requiring a diagnostic echo", async () => {
  fixture.platform = "desktop";
  await act(async () => {
    renderer = create(<BottomTerminal threadId="cave.rail.diagnostic" />, { createNodeMock: () => ({}) });
  });
  await vi.waitFor(() => expect(fixture.invoke.mock.calls.some(([cmd]) => cmd === "pty_start")).toBe(true));
  expect(fixture.invoke.mock.calls.some(([cmd]) => cmd === "pty_diagnose")).toBe(false);
  await act(async () => { resolveStart(); await fixture.start; });
});
afterEach(async () => {
  if (renderer) await act(async () => renderer!.unmount());
  renderer = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

for (const platform of ["desktop", "browser", "ios"]) {
  for (const duringStartup of [true, false]) {
    test(`${platform}: unmount ${duringStartup ? "during" : "after"} startup reaps the temporary shell`, async () => {
      fixture.platform = platform;
      await act(async () => {
        renderer = create(<BottomTerminal threadId="cave.auth.fixture" disposeOnUnmount />, { createNodeMock: () => ({}) });
      });
      await vi.waitFor(() => expect(fixture.invoke.mock.calls.some(([cmd]) => cmd === (platform === "desktop" ? "pty_start" : "connect"))).toBe(true));
      if (!duringStartup) await act(async () => { resolveStart(); await fixture.start; });
      await act(async () => renderer!.unmount());
      renderer = undefined;
      if (duringStartup) {
        expect(fixture.stop).not.toHaveBeenCalled();
        await act(async () => { resolveStart(); await fixture.start; });
      }
      expect(fixture.stop).toHaveBeenCalledTimes(1);
    });
  }
}

test("ordinary desktop terminals keep their shell on unmount", async () => {
  fixture.platform = "desktop";
  await act(async () => {
    renderer = create(<BottomTerminal threadId="cave.rail.fixture" />, { createNodeMock: () => ({}) });
  });
  await vi.waitFor(() => expect(fixture.invoke.mock.calls.some(([cmd]) => cmd === "pty_start")).toBe(true));
  await act(async () => { resolveStart(); await fixture.start; });
  await act(async () => renderer!.unmount());
  renderer = undefined;
  expect(fixture.stop).not.toHaveBeenCalled();
});

// The Coding Desk's cap on live shells leaves a shell another terminal shows,
// such as Chat's rail, to that terminal's owner (#5795).
test("a terminal says which thread it shows while mounted, and only then", async () => {
  fixture.platform = "desktop";
  expect(terminalThreadMounted("cave.rail.shown")).toBe(false);
  let second!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<BottomTerminal threadId="cave.rail.shown" />, { createNodeMock: () => ({}) });
    second = create(<BottomTerminal threadId="cave.rail.shown" />, { createNodeMock: () => ({}) });
  });
  expect(terminalThreadMounted("cave.rail.shown")).toBe(true);
  await act(async () => second.unmount());
  expect(terminalThreadMounted("cave.rail.shown"), "one of two still shows it").toBe(true);
  await act(async () => renderer!.unmount());
  renderer = undefined;
  expect(terminalThreadMounted("cave.rail.shown")).toBe(false);
});

const authFailure: HarnessAuthFailure = { harness: "codex", harnessLabel: "Codex", loginCommand: "codex login", kind: "login" };

async function mountReadyTerminal(element: ReactElement, startCommand: string) {
  vi.useFakeTimers();
  await act(async () => {
    renderer = create(element, { createNodeMock: () => ({}) });
  });
  await vi.waitFor(() => expect(fixture.invoke.mock.calls.some(([cmd]) => cmd === startCommand)).toBe(true));
  await act(async () => { resolveStart(); await fixture.start; });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}

test("a native ephemeral terminal runs its ready callback once per replacement shell after Reconnect", async () => {
  fixture.platform = "desktop";
  await mountReadyTerminal(<BottomTerminal threadId="cave.auth.fixture" disposeOnUnmount onReady={(writer) => writer.write("codex login\r")} />, "pty_start");
  const startedIds = () => fixture.invoke.mock.calls.filter(([cmd]) => cmd === "pty_start").map(([, args]) => args.options.thread_id);
  const loginWrites = () => fixture.invoke.mock.calls.filter(([cmd]) => cmd === "pty_write").map(([, args]) => ({
    id: args.threadId,
    text: new TextDecoder().decode(new Uint8Array(args.bytes)),
  }));
  expect(loginWrites()).toEqual([{ id: startedIds()[0], text: "codex login\r" }]);

  // The desktop health probe finds no shell; Reconnect creates a new ephemeral PTY.
  for (let retry = 0; retry < 2; retry++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    const button = renderer!.root.findAllByType("button").find((node) => node.props.children === "Reconnect");
    expect(button).toBeDefined();
    await act(async () => button!.props.onClick());
    await vi.waitFor(() => expect(startedIds()).toHaveLength(retry + 2));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(new Set(startedIds()).size).toBe(retry + 2);
    expect(loginWrites()).toEqual(startedIds().map((id) => ({ id, text: "codex login\r" })));
  }
});

for (const platform of ["desktop", "browser", "ios"]) {
  test(`${platform}: reconnecting sign-in does not repeat the login command`, async () => {
    fixture.platform = platform;
    await mountReadyTerminal(<HarnessAuthTerminal failure={authFailure} onClose={() => {}} />, "connect");
    const bridge = fixture.bridges[0];
    expect(bridge.write).toHaveBeenCalledTimes(1);
    expect(new TextDecoder().decode(bridge.write.mock.calls[0][0])).toBe("codex login\r");
    let finishReconnect: (value: void | PromiseLike<void>) => void;
    bridge.reconnect.mockImplementation(() => new Promise<void>((resolve) => { finishReconnect = resolve; }));
    await act(async () => bridge.closeHandler(1006, "network lost"));
    // Keep recovering and healthy in separate renders, like a real handshake.
    expect(bridge.write).toHaveBeenCalledTimes(1);
    await act(async () => finishReconnect());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(bridge.reconnect).toHaveBeenCalledTimes(1);
    expect(bridge.write).toHaveBeenCalledTimes(1);
    expect(fixture.bridges).toHaveLength(1);
  });
}

for (const platform of ["desktop", "browser", "ios"]) {
  test(`${platform}: closing sign-in during startup never sends a late login command`, async () => {
    fixture.platform = platform;
    await act(async () => {
      renderer = create(<HarnessAuthTerminal failure={authFailure} onClose={() => {}} />, { createNodeMock: () => ({}) });
    });
    await vi.waitFor(() => expect(fixture.invoke.mock.calls.some(([cmd]) => cmd === "connect")).toBe(true));
    await act(async () => renderer!.unmount());
    renderer = undefined;
    await act(async () => { resolveStart(); await fixture.start; });
    expect(fixture.invoke.mock.calls.filter(([cmd]) => cmd === "pty_write")).toHaveLength(0);
    for (const bridge of fixture.bridges) expect(bridge.write).not.toHaveBeenCalled();
    expect(fixture.stop).toHaveBeenCalledTimes(1);
  });
}

// #7104: on desktop an ended shell left a pane that ignored every key.
test("desktop: a shell that ended says so, and a new one starts from the pane", async () => {
  fixture.platform = "desktop";
  await mountReadyTerminal(<BottomTerminal threadId="cave.rail.ended" />, "pty_start");
  const starts = () => fixture.invoke.mock.calls.filter(([cmd]) => cmd === "pty_start").length;
  expect(starts()).toBe(1);
  await act(async () => fixture.listeners["pty:exit"]({ payload: { thread_id: "cave.rail.ended", code: 0 } }));
  expect(JSON.stringify(renderer!.toJSON())).toContain("The shell ended.");
  const button = renderer!.root.findAllByType("button").find((node) => JSON.stringify(node.props.children).includes("Start a new shell"));
  await act(async () => button!.props.onClick());
  await vi.waitFor(() => expect(starts()).toBe(2));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(JSON.stringify(renderer!.toJSON())).not.toContain("The shell ended.");
  expect(fixture.stop).not.toHaveBeenCalled();
});
