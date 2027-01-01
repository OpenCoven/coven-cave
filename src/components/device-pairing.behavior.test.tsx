import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { DeviceRecord } from "@/lib/server/device-access/contract";
import { memoryStorage, testWindow } from "../../tests/fixtures/memory-storage.ts";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { DevicePairing } from "./device-pairing";

const announce = vi.hoisted(() => vi.fn());
vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce }) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const device = (status: DeviceRecord["status"]) => ({ device: { id: "request-1234-abcd5678", status } });
const unpaired = () => Response.json({ message: "No device." }, { status: 403 });
const server = { status: vi.fn<() => Response>(), request: vi.fn<() => Response>() };
const sent: unknown[] = [];
const location = { replace: vi.fn(), reload: vi.fn() };
let saved: Map<string, string>;
let renderer: ReactTestRenderer;

beforeEach(() => {
  vi.useFakeTimers();
  announce.mockReset();
  location.replace.mockReset();
  location.reload.mockReset();
  server.status.mockReset().mockImplementation(unpaired);
  server.request.mockReset().mockImplementation(() => Response.json(device("pending")));
  sent.length = 0;
  saved = new Map();
  vi.stubGlobal("localStorage", memoryStorage(saved));
  vi.stubGlobal("window", testWindow({ location }));
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (url === "/api/device-access/status") return server.status();
    sent.push(JSON.parse(String(options.body)));
    return server.request();
  });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const open = () => act(async () => { renderer = create(<DevicePairing />); });
const shown = () => textContent(renderer.toJSON());
const button = (name: string) => renderer.root.findAll((node) => node.type === "button" && textContent(node) === name)[0];
const press = (name: string) => act(async () => button(name).props.onClick());
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

test("a browser nobody has paired is simply asked to request access", async () => {
  await open();
  expect(shown()).not.toContain("Connection unavailable");
  expect(button("Request access").props.disabled).toBe(false);
});

test("a request shows the code to compare, waits for the desktop, then opens Cave", async () => {
  await open();
  server.status.mockImplementation(() => Response.json(device("pending")));
  await press("Request access");
  expect(textContent(renderer.root.findByType("code"))).toBe("abcd5678");
  expect(button("Request access").props.disabled).toBe(true);
  await wait(1_000);
  expect(location.replace).not.toHaveBeenCalled();
  server.status.mockImplementation(() => Response.json(device("allowed")));
  await wait(1_000);
  expect(location.replace).toHaveBeenCalledWith("/");
  const checks = server.status.mock.calls.length;
  await wait(10_000);
  expect(server.status).toHaveBeenCalledTimes(checks);
});

test("a refused browser stops checking, and asks again as the same browser under its new name", async () => {
  await open();
  server.status.mockImplementation(() => Response.json(device("denied")));
  await press("Request access");
  expect(shown()).toContain("A new request needs a new desktop approval.");
  const checks = server.status.mock.calls.length;
  await wait(10_000);
  expect(server.status).toHaveBeenCalledTimes(checks);
  act(() => renderer.root.findByType("input").props.onChange({ target: { value: "  Kitchen tablet " } }));
  await press("Request access");
  const installationId = saved.get("cave:device-installation");
  expect(installationId).toBeTruthy();
  expect(sent).toEqual([{ installationId, label: "Cave browser" }, { installationId, label: "Kitchen tablet" }]);
});

test.each([
  ["the desktop's reason", () => Response.json({ message: "Too many requests." }, { status: 429 }), "Too many requests."],
  ["a plain refusal", () => Response.json({}, { status: 403 }), "The desktop refused this request."],
  ["an unreadable answer", () => Response.json({ device: { status: "allowed" } }), "The desktop returned an invalid pairing response."],
])("a failed request shows %s and can be made again", async (_what, answer, message) => {
  await open();
  server.request.mockImplementation(answer);
  await press("Request access");
  expect(shown()).toContain(message);
  expect(shown()).not.toContain("Compare this code");
  expect(button("Request access").props.disabled).toBe(false);
  await press("Retry connection");
  expect(location.reload).toHaveBeenCalledOnce();
});

test("access revoked while waiting is reported", async () => {
  server.status.mockImplementation(() => Response.json(device("pending")));
  await open();
  server.status.mockImplementation(unpaired);
  await wait(2_000);
  expect(shown()).toContain("Device access is unavailable or has been revoked.");
});

test("leaving the page stops checking", async () => {
  server.status.mockImplementation(() => Response.json(device("pending")));
  await open();
  const checks = server.status.mock.calls.length;
  act(() => renderer.unmount());
  await wait(10_000);
  expect(server.status).toHaveBeenCalledTimes(checks);
});
