import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { memoryStorage } from "../../tests/fixtures/memory-storage.ts";
import { ScreenMagnificationController } from "./screen-magnification-controller";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | null = null;
let page: EventTarget;
let storage: Storage;
let scale: string | null;

function open(saved?: string) {
  storage = memoryStorage();
  if (saved) storage.setItem("cave:screen-scale", saved);
  vi.stubGlobal("window", Object.assign(page, { localStorage: storage }));
  act(() => { renderer = create(<ScreenMagnificationController />); });
}

function press(key: string, over: Partial<KeyboardEvent> = {}) {
  const event = Object.assign(new Event("keydown", { cancelable: true }), { key, metaKey: true, ctrlKey: false, altKey: false });
  for (const [name, value] of Object.entries(over)) Object.defineProperty(event, name, { value });
  page.dispatchEvent(event);
  return event.defaultPrevented;
}

beforeEach(() => {
  page = new EventTarget();
  scale = null;
  vi.stubGlobal("document", { documentElement: { setAttribute: (_name: string, value: string) => { scale = value; } } });
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

test("the saved size is back when the app opens, and plus, minus and zero change it", () => {
  open("125");
  expect(scale).toBe("125");
  expect(press("+")).toBe(true);
  expect(scale).toBe("150");
  press("=");
  expect(scale).toBe("150");
  press("-");
  expect(scale).toBe("125");
  press("0", { metaKey: false, ctrlKey: true });
  expect(scale).toBe("100");
  expect(storage.getItem("cave:screen-scale")).toBe("100");
});

test("other keys, plain typing and a press inside a text box are left alone", () => {
  open();
  const ignored: [string, Partial<KeyboardEvent>][] = [
    ["+", { metaKey: false }],
    ["+", { altKey: true }],
    ["s", {}],
    ["+", { target: Object.assign(new EventTarget(), { tagName: "TEXTAREA" }) }],
    ["+", { target: Object.assign(new EventTarget(), { tagName: "DIV", isContentEditable: true }) }],
  ];
  for (const [key, over] of ignored) expect(press(key, over)).toBe(false);
  expect(scale).toBe("100");
});

test("a size picked in another window is followed until this one closes", () => {
  open();
  const changedElsewhere = (key: string, value: string) => {
    storage.setItem(key, value);
    page.dispatchEvent(Object.assign(new Event("storage"), { key }));
  };
  changedElsewhere("cave:screen-scale", "150");
  expect(scale).toBe("150");

  act(() => renderer?.unmount());
  changedElsewhere("cave:screen-scale", "105");
  expect(press("0")).toBe(false);
  expect(scale).toBe("150");
});
