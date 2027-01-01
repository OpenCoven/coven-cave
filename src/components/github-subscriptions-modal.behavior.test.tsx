import type { ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { GithubSubscriptionsModal } from "./github-subscriptions-modal";

const announce = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/live-region", () => ({ useAnnouncer: () => ({ announce }) }));
vi.mock("@/components/ui/modal", () => ({ Modal: ({ children }: { children: ReactNode }) => <div role="dialog">{children}</div> }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
const request = vi.fn<typeof fetch>();
const onConnectPat = vi.fn();
const prefs = (...repos: string[]) =>
  Response.json({ ok: true, prefs: { enabled: true, events: { prOpened: true, ciCompleted: false }, repos } });

beforeEach(() => {
  request.mockReset();
  announce.mockClear();
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

const open = (hasPat = true) => act(async () => {
  renderer = create(<GithubSubscriptionsModal hasPat={hasPat} onConnectPat={onConnectPat} onClose={() => {}} />);
});
const shown = () => textContent(renderer.toJSON());
const button = (label: string) => renderer.root.find(
  (node) => node.type === "button" && (node.props["aria-label"] ?? textContent(node)) === label,
).props;
const field = () => renderer.root.find((node) => node.type === "input" && node.props["aria-label"] === "Repository to watch").props;
const type = (value: string) => act(() => field().onChange({ target: { value } }));
const watch = () => act(async () => renderer.root.findByType("form").props.onSubmit({ preventDefault() {} }));
const watched = () => renderer.root.findAllByType("li").map((row) => textContent(row));
const sent = () => request.mock.calls.filter(([, init]) => init?.method === "PATCH").map(([, init]) => JSON.parse(String(init?.body)));

test("without a GitHub sign-in it asks for one and reads nothing", async () => {
  await open(false);
  act(() => button("Sign in with GitHub").onClick({}));
  expect(onConnectPat).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
  expect(shown()).not.toContain("Loading");
});

test("repositories are added to and taken from the saved list", async () => {
  request.mockResolvedValueOnce(prefs("o/one")).mockResolvedValueOnce(prefs("o/one", "o/two")).mockResolvedValueOnce(prefs("o/two"));
  await open();
  type("  o/two ");
  await watch();
  expect(watched()).toEqual(["o/one", "o/two"]);
  expect(field().value).toBe("");
  await act(async () => button("Stop watching o/one").onClick({}));
  expect(watched()).toEqual(["o/two"]);
  expect(sent()).toEqual([{ repos: ["o/one", "o/two"] }, { repos: ["o/two"] }]);
  expect(announce.mock.calls.map(([message]) => message)).toEqual(["Watching o/two", "Stopped watching o/one"]);
});

test("a refused repository keeps the typed text, gives the reason and says nothing was added", async () => {
  request.mockResolvedValueOnce(prefs()).mockResolvedValueOnce(Response.json({ ok: false, error: "invalid repo: two" }, { status: 400 }))
    .mockRejectedValueOnce(new TypeError("offline"));
  await open();
  type("two");
  await watch();
  expect(shown()).toContain("invalid repo: two");
  expect(field().value).toBe("two");
  await watch();
  expect(shown()).toContain("Network error — please try again.");
  expect(watched()).toEqual([]);
  expect(announce).not.toHaveBeenCalled();
});

test("a blank name, or a second press while the first is saving, sends nothing", async () => {
  const answer = Promise.withResolvers<Response>();
  request.mockResolvedValueOnce(prefs()).mockReturnValueOnce(answer.promise);
  await open();
  type("  ");
  await watch();
  expect(sent()).toEqual([]);
  type("o/one");
  await watch();
  await watch();
  expect(button("Watch").disabled).toBe(true);
  expect(sent()).toEqual([{ repos: ["o/one"] }]);
  await act(async () => answer.resolve(prefs("o/one")));
  expect(watched()).toEqual(["o/one"]);
});
