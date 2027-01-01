import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LiveRegionProvider } from "@/components/ui/live-region";
import type { AgySetupStatus } from "@/lib/agy-install";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { AgySection } from "./settings-agy";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/harness-auth-terminal", () => ({
  HarnessAuthTerminal: ({ onClose }: { onClose: () => void }) => <button onClick={onClose}>Close terminal</button>,
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const installed: AgySetupStatus = {
  installed: true, source: "homebrew", version: "1.5.27", minimumVersion: "1.5.22", belowFloor: false,
  signIn: "signed-in", canInstall: false, canUpdate: true, manualCommand: null, guidance: "Homebrew keeps it up to date.",
};

let renderer: ReactTestRenderer;
const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const refreshed = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  request.mockReset();
  refreshed.mockReset();
  const page = new EventTarget();
  page.addEventListener("cave:familiars-refresh", refreshed);
  vi.stubGlobal("window", page);
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const answer = (status: unknown, code = 200) => Promise.resolve(Response.json({ status }, { status: code }));
const show = () => act(async () => { renderer = create(<LiveRegionProvider><AgySection /></LiveRegionProvider>); });
const button = (label: string) => renderer.root.findAllByType("button").filter((node) => textContent(node) === label)[0];
const press = (label: string) => act(async () => { button(label).props.onClick(); });
const text = () => textContent(renderer.root);

test.each([
  ["a refusal", () => Promise.resolve(Response.json({ error: "Homebrew is busy." }, { status: 503 })), "Homebrew is busy."],
  ["an answer that isn't a status", () => Promise.resolve(new Response("<html>")), "Couldn't check the Antigravity CLI. Try again."],
  ["no answer", () => Promise.reject(new TypeError("offline")), "Cave's server didn't answer. Try again."],
])("%s on the first check says why, and Retry recovers", async (_name, reply, message) => {
  request.mockImplementationOnce(reply);
  await show();
  expect(text()).toContain(message);
  request.mockImplementation(() => answer(installed));
  await press("Retry");
  expect(text()).toContain("Version 1.5.27 · signed in");
  expect(text()).not.toContain(message);
});

test("a sign-in Cave can't confirm is not shown as signed in", async () => {
  request.mockImplementation(() => answer({ ...installed, version: null, signIn: "unknown" }));
  await show();
  expect(text()).toContain("Installed · sign-in not confirmed");
  expect(button("Sign in to Antigravity CLI")).toBeDefined();
});

test("nothing else can be started during an update, and runtime lists refresh when it is done", async () => {
  request.mockImplementation(() => answer(installed));
  await show();
  const update = Promise.withResolvers<Response>();
  request.mockImplementation(() => update.promise);
  await press("Update with Homebrew");
  expect([button("Updating…"), button("Check again")].map((node) => node.props.disabled)).toEqual([true, true]);
  expect(text()).toContain("Homebrew can take a few minutes.");
  await act(async () => update.resolve(await answer({ ...installed, version: "1.6.0" })));
  expect(text()).toContain("Version 1.6.0 · signed in");
  expect(button("Update with Homebrew").props.disabled).toBe(false);
  expect(refreshed).toHaveBeenCalledOnce();
});

test("an update that gets no answer says so and can be tried again", async () => {
  request.mockImplementation(() => answer(installed));
  await show();
  request.mockRejectedValue(new TypeError("offline"));
  await press("Update with Homebrew");
  expect(text()).toContain("Cave's server didn't answer. Try again.");
  expect(button("Update with Homebrew").props.disabled).toBe(false);
  expect(refreshed).not.toHaveBeenCalled();
});

test("closing the sign-in terminal checks again", async () => {
  request.mockImplementation(() => answer({ ...installed, signIn: "signed-out" }));
  await show();
  await press("Sign in to Antigravity CLI");
  request.mockImplementation(() => answer(installed));
  await press("Close terminal");
  expect(button("Close terminal")).toBeUndefined();
  expect(text()).toContain("Version 1.5.27 · signed in");
});

test("leaving the page stops the check", async () => {
  request.mockImplementation(() => new Promise(() => {}));
  await show();
  const { signal } = request.mock.calls[0][1];
  expect(signal?.aborted).toBe(false);
  act(() => renderer.update(<></>));
  expect(signal?.aborted).toBe(true);
});

test("Check again says when the check failed, until one works", async () => {
  request.mockImplementation(() => answer(installed));
  await show();
  request.mockRejectedValueOnce(new TypeError("offline"));
  const problems = () => renderer.root.findAll((node) => node.type === "p" && node.props.role === "alert").map((node) => textContent(node));
  await press("Check again");
  expect(problems()).toEqual(["Cave's server didn't answer. Try again."]);
  await press("Check again");
  expect(problems()).toEqual([]);
});
