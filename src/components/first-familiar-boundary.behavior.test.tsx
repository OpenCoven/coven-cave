import { type ReactNode } from "react";
// @ts-expect-error -- react-test-renderer has no declarations in this repository.
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { FirstFamiliarRoutes } from "./first-familiar-boundary";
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
  [503, "local_daemon_offline", "coven daemon start"],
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
