import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { testWindow } from "../../tests/fixtures/memory-storage.ts";
import { MagicTriggers } from "./magic-triggers";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class PageElement {
  classes = new Set<string>();
  classList = { add: (name: string) => this.classes.add(name), remove: (name: string) => this.classes.delete(name) };
  constructor(private toggle: PageElement | null = null) {}
  closest(selector: string) { return selector === ".shell-top-toggle--nav" ? this.toggle : null; }
}

let renderer: ReactTestRenderer | null = null;
// Node's own EventTarget forgets that a listener was added for the capture phase.
let listening: { type: string; listener: (event: unknown) => void; capture: boolean }[];
let lessMotion: boolean;
beforeEach(() => {
  listening = [];
  lessMotion = false;
  vi.useFakeTimers();
  vi.stubGlobal("HTMLElement", PageElement);
  vi.stubGlobal("document", {
    addEventListener: (type: string, listener: (event: unknown) => void, capture = false) => { listening.push({ type, listener, capture }); },
    removeEventListener: (type: string, listener: (event: unknown) => void, capture = false) => {
      listening = listening.filter((entry) => entry.type !== type || entry.listener !== listener || entry.capture !== capture);
    },
  });
  vi.stubGlobal("window", testWindow({ setTimeout, matchMedia: () => ({ matches: lessMotion }) }));
  act(() => { renderer = create(<MagicTriggers />); });
});
const close = () => act(() => { renderer?.unmount(); renderer = null; });
afterEach(() => {
  close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const click = (target: PageElement) => listening.filter(({ type }) => type === "click").forEach(({ listener }) => listener({ target }));

test("clicking the icon inside the menu button sparkles the button, once", () => {
  const button = new PageElement();
  click(new PageElement(button));
  expect([...button.classes]).toEqual(["magic-cast"]);
  vi.advanceTimersByTime(1_000);
  expect([...button.classes]).toEqual([]);
});

test("nothing sparkles elsewhere, or for someone who asked for less motion", () => {
  const elsewhere = new PageElement();
  click(elsewhere);
  expect(elsewhere.classes.size).toBe(0);
  lessMotion = true;
  const button = new PageElement();
  click(new PageElement(button));
  expect(button.classes.size).toBe(0);
});

test("it stops listening when it leaves the page", () => {
  close();
  const button = new PageElement();
  click(new PageElement(button));
  expect(button.classes.size).toBe(0);
});
