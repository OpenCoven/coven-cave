import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { memoryStorage } from "../../tests/fixtures/memory-storage.ts";
import { markNeedsYouSeen, writeNeedsYouSeen } from "./needs-you-seen.ts";
import { useNeedsYouSeen } from "./use-needs-you-seen.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | null = null;
let shown: Record<string, string[]> = {};

function Counter({ name }: { name: string }) {
  shown[name] = [...useNeedsYouSeen()];
  return null;
}

const render = (...names: string[]) => act(() => {
  renderer = create(names.map((name) => createElement(Counter, { key: name, name })));
});

beforeEach(() => {
  shown = {};
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: memoryStorage() }));
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

test("asks dismissed before the page opened stay dismissed", () => {
  writeNeedsYouSeen(["chat-1@09:00"]);
  render("sidebar");
  expect(shown.sidebar).toEqual(["chat-1@09:00"]);
});

test("dismissing an ask updates every control that counts them", () => {
  render("sidebar", "inbox");
  act(() => { markNeedsYouSeen(new Set(["chat-1@09:00"]), ["chat-2@10:00"]); });
  expect(shown).toEqual({
    sidebar: ["chat-1@09:00", "chat-2@10:00"],
    inbox: ["chat-1@09:00", "chat-2@10:00"],
  });
});

test("a closed control stops listening", () => {
  const remove = vi.spyOn(window, "removeEventListener");
  const add = vi.spyOn(window, "addEventListener");
  render("inbox");
  const [event, listener] = add.mock.calls[0];
  act(() => renderer?.unmount());
  expect(remove).toHaveBeenCalledWith(event, listener);
});
