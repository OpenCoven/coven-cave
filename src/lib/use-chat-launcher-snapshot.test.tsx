import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useChatLauncherSnapshot } from "./use-chat-launcher-snapshot";

const hooks = vi.hoisted(() => ({
  startup: vi.fn<() => Promise<void>>(),
  focus: vi.fn<(refresh: () => void | Promise<void>) => void>(),
}));
vi.mock("./startup-gate.ts", () => ({ whenStartupSettled: hooks.startup }));
vi.mock("./use-refresh-on-focus.ts", () => ({ useRefreshOnFocus: hooks.focus }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Snapshot = { items: string[]; context: string | null };
type Request = {
  signal: AbortSignal;
  force: boolean;
  resolve: (snapshot: Snapshot) => void;
  reject: (error: Error) => void;
};

let renderer: ReactTestRenderer | undefined;
let snapshot: Snapshot & { loading: boolean };
const requests: Request[] = [];
const read = (signal: AbortSignal, force: boolean) =>
  new Promise<Snapshot>((resolve, reject) => requests.push({ signal, force, resolve, reject }));

function Probe({ enabled }: { enabled: boolean }) {
  snapshot = useChatLauncherSnapshot(read, null, enabled);
  return null;
}

async function render(enabled: boolean) {
  await act(async () => {
    if (renderer) renderer.update(<Probe enabled={enabled} />);
    else renderer = create(<Probe enabled={enabled} />);
  });
}

beforeEach(() => {
  requests.length = 0;
  hooks.startup.mockResolvedValue(undefined);
  hooks.focus.mockClear();
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
});

test("focus refresh supersedes an in-flight load and disabling preserves context", async () => {
  await render(true);
  const old = requests[0];
  expect(old.force).toBe(false);
  await act(async () => { void hooks.focus.mock.lastCall![0](); });
  const fresh = requests[1];
  expect(fresh.force).toBe(true);
  expect(old.signal.aborted).toBe(true);

  await act(async () => fresh.resolve({ items: ["fresh"], context: "selected project" }));
  await act(async () => old.resolve({ items: ["stale"], context: "old project" }));
  expect(snapshot).toEqual({ items: ["fresh"], context: "selected project", loading: false });

  await render(false);
  expect(snapshot).toEqual({ items: [], context: "selected project", loading: false });
  await render(true);
  await act(async () => requests[2].reject(new Error("offline")));
  expect(snapshot).toEqual({ items: [], context: null, loading: false });
});

test("disabling at startup cancels the pending read", async () => {
  const { promise: startup, resolve: openStartup } = Promise.withResolvers<void>();
  hooks.startup.mockReturnValueOnce(startup);
  await render(true);
  await render(false);
  await act(async () => openStartup());
  expect(requests).toHaveLength(0);
  expect(snapshot.loading).toBe(false);
});
