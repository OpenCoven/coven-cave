import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { ASANA_PAT_URL, InlineAsanaPATSetup } from "./asana-connect-inline";

const openExternalUrl = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/open-external", () => ({ openExternalUrl }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
const onSaved = vi.fn();
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  onSaved.mockClear();
  request.mockReset();
  vi.stubGlobal("fetch", request);
  act(() => { renderer = create(<InlineAsanaPATSetup onSaved={onSaved} />); });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

const field = () => renderer.root.findByType("input").props;
const button = (label: string) =>
  renderer.root.find((node) => node.type === "button" && textContent(node) === label).props;
const type = (value: string) => act(() => field().onChange({ target: { value } }));
const save = () => act(async () => button("Save").onClick());
const shown = () => textContent(renderer.toJSON());

test("the token is sent without the spaces a paste brings, and a good one reports back", async () => {
  request.mockResolvedValue(Response.json({ ok: true }));
  expect(field().type).toBe("password");
  type("  1/12:ab \n");
  await save();
  expect(request.mock.calls[0]?.[0]).toBe("/api/asana/pat");
  expect(request.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ pat: "1/12:ab" }));
  expect(onSaved).toHaveBeenCalledOnce();
});

test("a blank token is never sent", async () => {
  type("   ");
  expect(button("Save").disabled).toBe(true);
  await act(async () => field().onKeyDown({ key: "Enter" }));
  expect(request).not.toHaveBeenCalled();
  expect(shown()).toContain("Enter an Asana personal access token.");
});

test.each([
  ["a refusal gives Asana's reason", () => Promise.resolve(Response.json({ ok: false, error: "Token expired." }, { status: 401 })), "Token expired."],
  ["an answer that is not JSON still says it failed", () => Promise.resolve(new Response("<html>", { status: 502 })), "Failed to save."],
  ["a lost connection says to try again", () => Promise.reject(new TypeError("offline")), "Network error — please try again."],
])("%s, and the token can be sent again", async (_name, answer, message) => {
  request.mockImplementation(answer);
  type("1/12:ab");
  await save();
  expect(shown()).toContain(message);
  expect(onSaved).not.toHaveBeenCalled();
  expect(field().value).toBe("1/12:ab");
  expect(button("Save").disabled).toBe(false);
});

test("pressing Enter again while the token is being checked does not send it twice", () => {
  request.mockReturnValue(new Promise(() => {}));
  type("1/12:ab");
  act(() => field().onKeyDown({ key: "Enter" }));
  act(() => field().onKeyDown({ key: "Enter" }));
  expect(request).toHaveBeenCalledOnce();
});

test("Generate token opens Asana's own page", () => {
  act(() => button("Generate token →").onClick());
  expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(ASANA_PAT_URL);
});
