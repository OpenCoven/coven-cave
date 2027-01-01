import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { memoryStorage } from "../../tests/fixtures/memory-storage";
import { PINNED_SESSIONS_KEY, toggleStoredPinnedSession } from "./chat-session-prefs";
import { usePinnedSessions } from "./use-pinned-sessions";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | null = null;
let storage: Storage;
const Pins = () => createElement("p", null, usePinnedSessions().join(","));
const shown = () => renderer!.root.findAllByType("p").map((pins) => pins.props.children);

beforeEach(() => {
  storage = memoryStorage();
  vi.stubGlobal("window", { localStorage: storage });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

test("a pin toggled in one place shows in every list", async () => {
  storage.setItem(PINNED_SESSIONS_KEY, '["old"]');
  act(() => { renderer = create(createElement("div", null, createElement(Pins), createElement(Pins))); });
  expect(shown()).toEqual(["old", "old"]);

  await act(async () => toggleStoredPinnedSession("new"));
  expect(shown()).toEqual(["old,new", "old,new"]);

  await act(async () => toggleStoredPinnedSession("old"));
  expect(shown()).toEqual(["new", "new"]);
});

test("the server's page has no pins, so it matches the first browser render", () => {
  storage.setItem(PINNED_SESSIONS_KEY, '["old"]');
  expect(renderToString(createElement(Pins))).toBe("<p></p>");
});
