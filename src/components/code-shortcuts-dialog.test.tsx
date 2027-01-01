import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, test, vi, beforeEach, afterEach } from "vitest";

import { CodeShortcutsDialog } from "./code-shortcuts-dialog";
import { defaultCodeKeymap } from "@/lib/code-shortcuts";

vi.mock("react-dom", () => ({ createPortal: (node: unknown) => node }));
vi.mock("@/lib/icon", () => ({ Icon: () => null }));

const announce = vi.fn();
vi.mock("@/components/ui/live-region", () => ({
  useAnnouncer: () => ({ announce }),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { document?: unknown }).document = { body: {} };

type WindowListener = (event: KeyboardEvent) => void;

let listeners: Record<string, WindowListener[]>;
let previousWindow: typeof globalThis.window | undefined;

function dispatchKey(event: Partial<KeyboardEvent> & { key: string }) {
  let defaultPrevented = false;
  const keyboardEvent = {
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    get defaultPrevented() { return defaultPrevented; },
    preventDefault() {
      defaultPrevented = true;
    },
    stopPropagation() {},
    ...event,
  } as KeyboardEvent;
  for (const listener of listeners.keydown ?? []) listener(keyboardEvent);
  return keyboardEvent;
}

beforeEach(() => {
  listeners = {};
  previousWindow = globalThis.window;
  globalThis.window = {
    addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      const fn = typeof listener === "function" ? listener : listener.handleEvent.bind(listener);
      listeners[type] ??= [];
      listeners[type].push(fn as WindowListener);
    },
    removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      const fn = typeof listener === "function" ? listener : listener.handleEvent.bind(listener);
      listeners[type] = (listeners[type] ?? []).filter((candidate) => candidate !== fn);
    },
  } as typeof globalThis.window;
  announce.mockReset();
});

afterEach(() => {
  if (previousWindow) globalThis.window = previousWindow;
  else delete (globalThis as { window?: typeof globalThis.window }).window;
});

test("reserved queue combos are refused during rebinding", () => {
  const onChange = vi.fn();
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <CodeShortcutsDialog
        open
        onClose={() => {}}
        keymap={defaultCodeKeymap()}
        onChange={onChange}
      />,
    );
  });

  const rebind = renderer.root.findAll(
    (node) => node.type === "button" && node.children.join("") === "Rebind",
  )[0];
  act(() => rebind.props.onClick());
  act(() => {
    dispatchKey({ key: "/", shiftKey: false });
  });

  expect(onChange).not.toHaveBeenCalled();
  expect(announce).toHaveBeenCalledWith("That shortcut is reserved for the session queue.");
});

// #5795: capture took Tab, Enter, Space and the arrows as bindings.
function startCapture(onChange: () => void) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <CodeShortcutsDialog open onClose={() => {}} keymap={defaultCodeKeymap()} onChange={onChange} />,
    );
  });
  const rebind = renderer.root.findAll(
    (node) => node.type === "button" && node.props["aria-label"] === "Rebind Switch session",
  )[0];
  act(() => rebind.props.onClick());
  const capturing = () =>
    renderer.root.findAll((node) => node.type === "button" && node.props["aria-label"] === "Cancel rebinding Switch session").length === 1;
  return { capturing };
}

test("Tab ends the capture and moves on, binding nothing", () => {
  const onChange = vi.fn();
  const { capturing } = startCapture(onChange);
  expect(capturing()).toBe(true);
  let event!: KeyboardEvent;
  act(() => {
    event = dispatchKey({ key: "Tab" });
  });
  expect(onChange).not.toHaveBeenCalled();
  expect(event.defaultPrevented, "the browser still moves focus").toBe(false);
  expect(capturing()).toBe(false);
  expect(announce).toHaveBeenCalledWith("Rebinding cancelled.");
});

test("Enter, Space and the arrows on their own are refused, with a reason", () => {
  const onChange = vi.fn();
  const { capturing } = startCapture(onChange);
  for (const key of ["Enter", " ", "ArrowDown", "PageUp"]) {
    let event!: KeyboardEvent;
    act(() => {
      event = dispatchKey({ key });
    });
    expect(event.defaultPrevented, `${key} doesn't press the focused control`).toBe(true);
  }
  expect(onChange).not.toHaveBeenCalled();
  expect(capturing(), "still waiting for a usable combo").toBe(true);
  expect(announce).toHaveBeenCalledWith(expect.stringMatching(/^Enter is how the desk is used from the keyboard, so a shortcut with it needs/));
  expect(announce).toHaveBeenCalledWith(expect.stringMatching(/^An arrow key is how the desk/));
  expect(announce).toHaveBeenCalledWith(expect.stringMatching(/^Page Up is how the desk/));
  // With a modifier the same key binds.
  act(() => {
    dispatchKey({ key: "Enter", altKey: true });
  });
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange.mock.calls[0][0].picker).toBe("Alt+Enter");
});
