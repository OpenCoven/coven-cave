import { type ReactNode } from "react";
// @ts-expect-error -- react-test-renderer has no declarations in this repository.
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { FirstFamiliarRoutes } from "./first-familiar-boundary";
import { Button } from "./ui/button";
import { Modal } from "./ui/modal";

vi.mock("next/navigation", () => ({ usePathname: () => "/settings" }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("./ui/modal", () => ({ Modal: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("./ui/live-region", () => ({ useAnnouncer: () => ({ announce() {} }) }));

let renderer: ReactTestRenderer;
afterEach(async () => {
  if (renderer) await act(async () => renderer.unmount());
  vi.unstubAllGlobals();
});

test("a deep link stays blocked through dismissal and connection errors until the roster confirms a familiar", async () => {
  vi.stubGlobal("window", new EventTarget());
  const fetchRoster = vi.fn()
    .mockResolvedValueOnce(Response.json({ ok: true, familiars: [] }))
    .mockResolvedValueOnce(Response.json({ ok: false }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ok: true, familiars: [{ id: "nova" }] }));
  vi.stubGlobal("fetch", fetchRoster);
  await act(async () => { renderer = create(<FirstFamiliarRoutes introduced={false}><main>Settings</main></FirstFamiliarRoutes>); });
  const dialog = () => renderer.root.findByType(Modal).props;
  expect(dialog().dismissOnEscape).toBe(false);
  expect(dialog().dismissOnBackdrop).toBe(false);
  await act(async () => dialog().onClose());
  expect(renderer.root.findAllByType("main")).toHaveLength(0);
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(renderer.root.findAllByProps({ role: "alert" })).toHaveLength(1);
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(dialog().dismissOnEscape).toBe(true);
  await act(async () => dialog().onClose());
  expect(renderer.root.findByType("main").children).toEqual(["Settings"]);
});

test("saved setup lets a returning workspace open directly while offline", async () => {
  const fetchRoster = vi.fn();
  vi.stubGlobal("fetch", fetchRoster);
  await act(async () => { renderer = create(<FirstFamiliarRoutes introduced><main>Settings</main></FirstFamiliarRoutes>); });
  expect(renderer.root.findByType("main").children).toEqual(["Settings"]);
  expect(fetchRoster).not.toHaveBeenCalled();
});

test.each([
  [401, "unauthorized", "Reconnect to the hub"],
  [403, "unauthorized", "Reconnect to the hub"],
  [503, undefined, "Check your connection"],
  [500, "local_daemon_offline", "Check your connection"],
] as const)("offers safe recovery for %i %s without admitting the workspace", async (status, reason, hint) => {
  vi.stubGlobal("window", new EventTarget());
  const fetchRoster = vi.fn()
    .mockResolvedValueOnce(Response.json({ ok: false, reason, error: "private detail", familiars: [] }, { status }))
    .mockResolvedValueOnce(Response.json({ ok: true, familiars: [] }));
  vi.stubGlobal("fetch", fetchRoster);
  await act(async () => { renderer = create(<FirstFamiliarRoutes introduced={false}>Settings</FirstFamiliarRoutes>); });
  const alert = renderer.root.findByProps({ role: "alert" });
  expect(alert.children.join("")).toContain(hint);
  expect(alert.children.join("")).not.toContain("private detail");
  expect(renderer.root.findByType(Modal).props.dismissOnEscape).toBe(false);
  expect(fetchRoster).toHaveBeenCalledTimes(1);
  await act(async () => renderer.root.findByType("button").props.onClick());
  expect(renderer.root.findAllByProps({ role: "alert" })).toHaveLength(0);
  expect(JSON.stringify(renderer.toJSON())).toContain("Summon a familiar");
  expect(renderer.root.findByType(Modal).props.dismissOnEscape).toBe(false);
});

test("a late failure cannot replace a successful retry after a timeout", async () => {
  vi.stubGlobal("window", new EventTarget());
  let finish!: (value: Response) => void;
  const pending = new Promise<Response>((resolve) => { finish = resolve; });
  vi.stubGlobal("fetch", vi.fn()
    .mockRejectedValueOnce(new DOMException("private detail", "TimeoutError"))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(Response.json({ ok: true, familiars: [{ id: "nova" }] })));
  await act(async () => { renderer = create(<FirstFamiliarRoutes introduced={false}>Settings</FirstFamiliarRoutes>); });
  expect(renderer.root.findByProps({ role: "alert" }).children.join("")).toContain("Check your connection");
  await act(async () => window.dispatchEvent(new Event("focus")));
  await act(async () => renderer.root.findByType("button").props.onClick());
  await act(async () => finish(Response.json({ ok: false, reason: "unauthorized" }, { status: 401 })));
  expect(renderer.root.findAllByProps({ role: "alert" })).toHaveLength(0);
  expect(renderer.root.findByType(Modal).props.dismissOnEscape).toBe(true);
});

/** Coven is stopped on this computer; `start` answers the start route and then changes the roster. */
async function openWithCovenStopped(start: () => Promise<Response>, rosterAfterStart: () => Response) {
  vi.stubGlobal("window", new EventTarget());
  let pressed = false;
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${input}`);
    if (input === "/api/daemon/start") {
      pressed = true;
      return start();
    }
    return pressed
      ? rosterAfterStart()
      : Response.json({ ok: false, reason: "local_daemon_offline", error: "private detail", familiars: [] }, { status: 503 });
  }));
  await act(async () => { renderer = create(<FirstFamiliarRoutes introduced={false}>Settings</FirstFamiliarRoutes>); });
  return calls;
}
const button = (label: string) => renderer.root.findAllByType(Button)
  .find((node: { props: { children?: unknown } }) => node.props.children === label).findByType("button");
const shown = () => JSON.stringify(renderer.toJSON());

test("Coven stopped before a first familiar is started from the screen, never by itself", async () => {
  const calls = await openWithCovenStopped(
    async () => Response.json({ ok: true }),
    () => Response.json({ ok: true, familiars: [] }),
  );
  expect(calls).toEqual(["GET /api/familiars"]);
  expect(shown()).toContain("Coven isn’t running");
  expect(shown()).not.toMatch(/terminal|coven daemon start|private detail/);
  await act(async () => button("Start Coven").props.onClick());
  expect(calls).toEqual(["GET /api/familiars", "POST /api/daemon/start", "GET /api/familiars"]);
  expect(shown()).toContain("Summon a familiar");
  expect(renderer.root.findAllByProps({ role: "alert" })).toHaveLength(0);
  expect(renderer.root.findByType(Modal).props.dismissOnEscape).toBe(false);
});

test.each([
  ["refuses", async () => Response.json({ ok: false, error: "private detail" }, { status: 500 })],
  ["cannot be reached", async () => { throw new TypeError("private detail"); }],
] as const)("says so in plain words when starting Coven %s, and lets the person try again", async (_label, start) => {
  const calls = await openWithCovenStopped(
    start,
    () => Response.json({ ok: false, reason: "local_daemon_offline", familiars: [] }, { status: 503 }),
  );
  await act(async () => button("Start Coven").props.onClick());
  const alert = renderer.root.findByProps({ role: "alert" }).children.join("");
  expect(alert).toContain("Coven didn’t start");
  expect(shown()).not.toMatch(/terminal|private detail/);
  await act(async () => button("Start Coven").props.onClick());
  expect(calls.filter((call) => call === "POST /api/daemon/start")).toHaveLength(2);
});

test("a start in progress is announced and cannot be sent twice", async () => {
  let finish!: (value: Response) => void;
  const calls = await openWithCovenStopped(
    () => new Promise<Response>((resolve) => { finish = resolve; }),
    () => Response.json({ ok: true, familiars: [{ id: "nova" }] }),
  );
  await act(async () => { button("Start Coven").props.onClick(); });
  expect(renderer.root.findByProps({ role: "status" }).children.join("")).toContain("Starting Coven");
  expect(button("Start Coven").props.disabled).toBe(true);
  // Coming back to the window must not replace the progress message either.
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(calls).toEqual(["GET /api/familiars", "POST /api/daemon/start"]);
  await act(async () => finish(Response.json({ ok: true })));
  expect(shown()).toContain("Your familiar is ready");
});

test("only a Coven stopped on this computer offers the start button", async () => {
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: false, reason: "unauthorized" }, { status: 401 })));
  await act(async () => { renderer = create(<FirstFamiliarRoutes introduced={false}>Settings</FirstFamiliarRoutes>); });
  expect(shown()).not.toContain("Start Coven");
  expect(shown()).toContain("Retry");
});
