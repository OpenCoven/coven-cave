import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { chatTerminalKept, resetChatTerminalKeepForTests } from "@/lib/chat-terminal-keep";
import { memoryStorage } from "../../tests/fixtures/memory-storage.ts";
import { ChatTerminalFooter } from "./chat-terminal-footer";

const shells = vi.hoisted(() => ({ started: [] as string[], stopped: [] as string[] }));
vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/lazy-surfaces", async () => {
  const { useEffect } = await import("react");
  return {
    RailTerminalPanel: function Shell({ sessionId }: { sessionId: string }) {
      useEffect(() => {
        shells.started.push(sessionId);
        return () => { shells.stopped.push(sessionId); };
      }, [sessionId]);
      return <pre>{sessionId}</pre>;
    },
  };
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** The little of an element the footer asks for. */
class FakeElement {
  isConnected = true;
  constructor(readonly name: string) {}
  focus() { page.activeElement = this; }
  getClientRects() { return this.isConnected ? [1] : []; }
  querySelector() { return null; }
}
const page = { activeElement: new FakeElement("body"), dialogs: [] as FakeElement[], querySelectorAll: () => page.dialogs };
const keys = new Set<(event: object) => void>();

let renderer: ReactTestRenderer;
const footer = (sessionId: string | null) => <ChatTerminalFooter sessionId={sessionId} projectRoot="/work/cave" footer={(trigger) => <footer>{trigger}</footer>} />;
beforeEach(() => {
  shells.started.length = shells.stopped.length = page.dialogs.length = 0;
  page.activeElement = new FakeElement("message box");
  resetChatTerminalKeepForTests();
  vi.stubGlobal("HTMLElement", FakeElement);
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", {
    HTMLElement: FakeElement, innerHeight: 900, localStorage: memoryStorage(), sessionStorage: memoryStorage(),
    addEventListener: (type: string, listener: (event: object) => void) => { if (type === "keydown") keys.add(listener); },
    removeEventListener: (type: string, listener: (event: object) => void) => { if (type === "keydown") keys.delete(listener); },
  });
  act(() => { renderer = create(footer("s1"), { createNodeMock: (element) => new FakeElement(String(element.type)) }); });
});
afterEach(() => {
  act(() => renderer.unmount());
  expect(keys.size).toBe(0);
  vi.unstubAllGlobals();
});

const button = () => renderer.root.findAllByType("button")[0];
const press = () => act(() => button().props.onClick({}));
const open = () => button().props["aria-expanded"];
function key(over: object = {}) {
  const event = { ctrlKey: true, altKey: false, metaKey: false, shiftKey: false, key: "`", code: "Backquote", repeat: false, defaultPrevented: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...over };
  act(() => keys.forEach((listener) => listener(event)));
  return event;
}

test("no shell starts until the terminal is opened, and closing leaves it running", () => {
  expect(shells.started).toEqual([]);
  press();
  expect(shells.started).toEqual(["s1"]);
  expect(chatTerminalKept("cave.rail.s1")).toBe(true);
  press();
  expect(open()).toBe(false);
  expect(renderer.root.findByType("section").props.hidden).toBe(true);
  expect(shells.stopped).toEqual([]);
});

test("opening moves focus to the terminal and closing gives it back", () => {
  const before = page.activeElement;
  press();
  expect(page.activeElement.name).toBe("section");
  press();
  expect(page.activeElement).toBe(before);
  press();
  before.isConnected = false;
  press();
  expect(page.activeElement.name).toBe("button");
});

test("Control and backquote toggles once, however long it is held", () => {
  expect(key().preventDefault).toHaveBeenCalledOnce();
  expect(open()).toBe(true);
  expect(key({ repeat: true }).preventDefault).toHaveBeenCalledOnce();
  expect(open()).toBe(true);
  key();
  expect(open()).toBe(false);
});

test.each([{ ctrlKey: false }, { metaKey: true }, { shiftKey: true }, { isComposing: true }, { key: "a", code: "KeyA" }])("another key press is left alone: %j", (over) => {
  expect(key(over).preventDefault).not.toHaveBeenCalled();
  expect(open()).toBe(false);
});

test("the shortcut does nothing behind an open dialog", () => {
  page.dialogs.push(new FakeElement("dialog"));
  key();
  expect(open()).toBe(false);
});

test("another chat starts no shell of its own while the terminal is closed", () => {
  press();
  press();
  act(() => renderer.update(footer("s2")));
  expect(shells.started).toEqual(["s1"]);
  act(() => renderer.update(footer(null)));
  expect(renderer.root.findAllByType("pre")).toHaveLength(0);
});
