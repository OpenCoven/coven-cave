import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("react-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-dom")>();
  return { ...actual, createPortal: (children: ReactNode) => children };
});

vi.mock("@/lib/icon", () => ({
  Icon: ({ name, ...props }: ComponentProps<"span"> & { name: string }) => <span {...props} data-icon={name} />,
}));

import { AvatarLightbox } from "./avatar-lightbox";
import { Modal } from "./modal";
import { Popover, PopoverLayersContext, PopoverSubmenu } from "./popover";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | null = null;
let activeElement: unknown;
let body: { nodeType: number; contains: () => boolean; focus(): void };
type Listener = (event: object) => void;
type ListenerOptions = boolean | AddEventListenerOptions;
type ListenerStore = Map<string, { listener: Listener; capture: boolean }[]>;
let windowListeners: ListenerStore;
let documentListeners: ListenerStore;
let nodesByClass: Map<string, ReturnType<typeof makeNode>>;
let modalFocusable: object;

const isCapture = (options?: ListenerOptions) => options === true || (typeof options === "object" && options.capture === true);

function addListener(store: ListenerStore, type: string, listener: Listener, options?: ListenerOptions) {
  const listeners = store.get(type) ?? [];
  listeners.push({ listener, capture: isCapture(options) });
  store.set(type, listeners);
}

function removeListener(store: ListenerStore, type: string, listener: Listener, options?: ListenerOptions) {
  const capture = isCapture(options);
  store.set(
    type,
    (store.get(type) ?? []).filter(
      (entry) => entry.listener !== listener || entry.capture !== capture,
    ),
  );
}

class MockHTMLElement {}

function installDom() {
  vi.stubGlobal("HTMLElement", MockHTMLElement);
  windowListeners = new Map();
  documentListeners = new Map();
  nodesByClass = new Map();
  body = {
    nodeType: 1,
    contains: () => false,
    focus() {
      activeElement = body;
      modalFocusable = {
        nodeType: 1,
        hasAttribute: () => false,
        getClientRects: () => [{ width: 1, height: 1 }],
        focus() {
          activeElement = modalFocusable;
        },
      };
    },
  };
  activeElement = body;

  vi.stubGlobal("document", {
    body,
    get activeElement() {
      return activeElement;
    },
    addEventListener(type: string, listener: Listener, options?: ListenerOptions) {
      addListener(documentListeners, type, listener, options);
    },
    removeEventListener(type: string, listener: Listener, options?: ListenerOptions) {
      removeListener(documentListeners, type, listener, options);
    },
  });
  vi.stubGlobal("window", {
    HTMLElement: MockHTMLElement,
    innerWidth: 1280,
    innerHeight: 800,
    visualViewport: undefined,
    addEventListener(type: string, listener: Listener, options?: ListenerOptions) {
      addListener(windowListeners, type, listener, options);
    },
    removeEventListener(type: string, listener: Listener, options?: ListenerOptions) {
      removeListener(windowListeners, type, listener, options);
    },
  });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
}

function makeNode(props: { className?: string }) {
  const classes = typeof props.className === "string" ? props.className.split(/\s+/) : [];
  const isModal = classes.includes("ui-modal");
  const node = {
    nodeType: 1,
    scrollHeight: 240,
    offsetWidth: 240,
    getBoundingClientRect: () => ({
      top: 100,
      left: 200,
      right: 300,
      bottom: 132,
      width: 100,
      height: 32,
    }),
    querySelector: () => (isModal ? modalFocusable : null),
    querySelectorAll: () => (isModal ? [modalFocusable] : []),
    getClientRects: () => [{ width: 1, height: 1 }],
    hasAttribute: () => false,
    contains(target: unknown): boolean {
      return target === node;
    },
    focus() {
      activeElement = node;
    },
  };
  for (const className of classes) nodesByClass.set(className, node);
  return node;
}

function createNodeMock(element: { type: string; props?: { className?: string } }) {
  const node = Object.assign(makeNode(element.props ?? {}), { tagName: element.type.toUpperCase() });
  return Object.setPrototypeOf(node, MockHTMLElement.prototype);
}

function renderedDialogs() {
  return renderer!.root.findAll((node) => typeof node.type === "string" && node.props.role === "dialog");
}

function hostButton(label: string) {
  return renderer!.root.find(
    (node) => node.type === "button" && node.props["aria-label"] === label,
  );
}

function backdrop() {
  return renderer!.root.find(
    (node) =>
      node.type === "div" &&
      typeof node.props.className === "string" &&
      node.props.className.includes("ui-modal-backdrop"),
  );
}

function dispatchDocument(type: string, target: unknown) {
  for (const { listener } of documentListeners.get(type) ?? []) listener({ target });
}

function dispatchEscape() {
  let stopped = false;
  let immediateStopped = false;
  const event = {
    key: "Escape",
    stopPropagation() {
      stopped = true;
    },
    stopImmediatePropagation() {
      stopped = true;
      immediateStopped = true;
    },
  };
  const listeners = windowListeners.get("keydown") ?? [];
  for (const { listener } of listeners.filter((entry) => entry.capture)) {
    listener(event);
    if (immediateStopped) return;
  }
  if (stopped) return;
  for (const { listener } of listeners.filter((entry) => !entry.capture)) {
    listener(event);
    if (immediateStopped) return;
  }
}

function dispatchTab() {
  const event = {
    key: "Tab",
    shiftKey: false,
    preventDefault() {},
  };
  const listeners = windowListeners.get("keydown") ?? [];
  for (const { listener } of listeners.filter((entry) => entry.capture)) listener(event);
  for (const { listener } of listeners.filter((entry) => !entry.capture)) listener(event);
}

beforeEach(() => {
  installDom();
});

afterEach(() => {
  if (renderer) {
    act(() => renderer!.unmount());
    renderer = null;
  }
  vi.unstubAllGlobals();
});

describe("AvatarLightbox nested in Popover", () => {
  test("Escape closes only the most recently opened independent root Popover", () => {
    const firstClose = vi.fn();
    const secondClose = vi.fn();

    function Scene() {
      const firstAnchorRef = useRef<HTMLButtonElement>(null);
      const secondAnchorRef = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button ref={firstAnchorRef}>first anchor</button>
          <Popover
            open
            onOpenChange={firstClose}
            anchorRef={firstAnchorRef}
            ariaLabel="First menu"
          >
            first
          </Popover>
          <button ref={secondAnchorRef}>second anchor</button>
          <Popover
            open
            onOpenChange={secondClose}
            anchorRef={secondAnchorRef}
            ariaLabel="Second menu"
          >
            second
          </Popover>
        </>
      );
    }

    act(() => {
      renderer = create(<Scene />, { createNodeMock });
    });
    act(() => dispatchEscape());
    expect(firstClose).not.toHaveBeenCalled();
    expect(secondClose).toHaveBeenCalledOnce();
    expect(secondClose).toHaveBeenCalledWith(false);
  });

  test("a newer independent Modal owns Escape over a covered Popover tree", () => {
    const ownerClose = vi.fn();
    const independentClose = vi.fn();

    function Scene() {
      const anchorRef = useRef<HTMLButtonElement>(null);
      const [independentOpen, setIndependentOpen] = useState(false);
      return (
        <>
          <button ref={anchorRef}>anchor</button>
          <Popover open onOpenChange={ownerClose} anchorRef={anchorRef} ariaLabel="Avatar menu">
            <AvatarLightbox src="/wren.png" label="Wren">
              <span>wren</span>
            </AvatarLightbox>
          </Popover>
          <button
            aria-label="Open independent modal"
            onClick={() => setIndependentOpen(true)}
          >
            Open
          </button>
          <Modal
            open={independentOpen}
            onClose={() => {
              independentClose();
              setIndependentOpen(false);
            }}
            ariaLabel="Independent modal"
          >
            Independent
          </Modal>
        </>
      );
    }

    act(() => {
      renderer = create(<Scene />, { createNodeMock });
    });
    act(() => hostButton("Enlarge Wren avatar").props.onClick());
    act(() => hostButton("Open independent modal").props.onClick());
    expect(renderedDialogs()).toHaveLength(3);

    act(() => dispatchEscape());
    expect(independentClose).toHaveBeenCalledOnce();
    expect(ownerClose).not.toHaveBeenCalled();
    expect(renderedDialogs()).toHaveLength(2);

    act(() => dispatchEscape());
    expect(ownerClose).not.toHaveBeenCalled();
    expect(renderedDialogs()).toHaveLength(1);
  });

  test("sibling Popovers inside one Modal do not share an Escape handler", () => {
    const firstClose = vi.fn();
    const secondClose = vi.fn();

    function ModalContents() {
      const firstAnchorRef = useRef<HTMLButtonElement>(null);
      const secondAnchorRef = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button ref={firstAnchorRef}>first anchor</button>
          <Popover
            open
            onOpenChange={firstClose}
            anchorRef={firstAnchorRef}
            ariaLabel="First modal menu"
          >
            first
          </Popover>
          <button ref={secondAnchorRef}>second anchor</button>
          <Popover
            open
            onOpenChange={secondClose}
            anchorRef={secondAnchorRef}
            ariaLabel="Second modal menu"
          >
            second
          </Popover>
        </>
      );
    }

    act(() => {
      renderer = create(
        <Modal open onClose={() => {}} ariaLabel="Parent modal">
          <ModalContents />
        </Modal>,
        { createNodeMock },
      );
    });
    act(() => dispatchEscape());
    expect(firstClose).not.toHaveBeenCalled();
    expect(secondClose).toHaveBeenCalledOnce();
    expect(secondClose).toHaveBeenCalledWith(false);
  });

  test("ordinary parent re-renders do not churn layer registration", () => {
    const cleanup = vi.fn();
    const register = vi.fn(() => cleanup);
    const uncover = vi.fn();
    const cover = vi.fn(() => uncover);
    const layers = { register, contains: () => false, cover };

    function Scene({ revision }: { revision: number }) {
      return (
        <PopoverLayersContext.Provider value={layers}>
          <span>{revision}</span>
          <AvatarLightbox src="/avatar.png" label="Wren">
            <span>avatar</span>
          </AvatarLightbox>
        </PopoverLayersContext.Provider>
      );
    }

    act(() => {
      renderer = create(<Scene revision={1} />, { createNodeMock });
    });
    act(() => hostButton("Enlarge Wren avatar").props.onClick());
    expect(register).toHaveBeenCalledTimes(1);
    expect(cover).toHaveBeenCalledTimes(1);
    expect(cleanup).not.toHaveBeenCalled();
    expect(uncover).not.toHaveBeenCalled();

    act(() => renderer!.update(<Scene revision={2} />));
    expect(register).toHaveBeenCalledTimes(1);
    expect(cover).toHaveBeenCalledTimes(1);
    expect(cleanup).not.toHaveBeenCalled();
    expect(uncover).not.toHaveBeenCalled();

    act(() => backdrop().props.onClick());
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(uncover).toHaveBeenCalledTimes(1);
  });

  test("backdrop and Escape dismiss only the lightbox and return focus to its trigger", () => {
    const popoverClose = vi.fn();

    function Scene() {
      const anchorRef = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button ref={anchorRef}>anchor</button>
          <Popover open onOpenChange={popoverClose} anchorRef={anchorRef} ariaLabel="Avatar menu">
            <AvatarLightbox src="/avatar.png" label="Wren">
              <span>avatar</span>
            </AvatarLightbox>
          </Popover>
        </>
      );
    }

    act(() => {
      renderer = create(<Scene />, { createNodeMock });
    });

    const trigger = hostButton("Enlarge Wren avatar");
    activeElement = makeNode(trigger.props);
    act(() => trigger.props.onClick());
    expect(
      renderer!.root.find(
        (node) =>
          node.type === "div" &&
          typeof node.props.className === "string" &&
          node.props.className.split(/\s+/).includes("ui-popover"),
      ).props["data-covered"],
    ).toBe(true);
    const firstBackdrop = backdrop();
    const backdropNode = nodesByClass.get("ui-modal-backdrop");

    act(() => dispatchDocument("mousedown", backdropNode));
    expect(popoverClose).not.toHaveBeenCalled();
    act(() => firstBackdrop.props.onClick());
    expect(popoverClose).not.toHaveBeenCalled();
    expect(renderedDialogs()).toHaveLength(1);
    expect(
      renderer!.root.find(
        (node) =>
          node.type === "div" &&
          typeof node.props.className === "string" &&
          node.props.className.split(/\s+/).includes("ui-popover"),
      ).props["data-covered"],
    ).toBeUndefined();

    const reopenedTrigger = hostButton("Enlarge Wren avatar");
    const triggerNode = makeNode(reopenedTrigger.props);
    activeElement = triggerNode;
    act(() => reopenedTrigger.props.onClick());
    act(() => dispatchEscape());
    expect(popoverClose).not.toHaveBeenCalled();
    expect(renderedDialogs()).toHaveLength(1);
    expect(activeElement).toBe(triggerNode);
  });

  test("a Popover opened inside the lightbox remains interactive and closes before the Modal", () => {
    const ownerClose = vi.fn();

    function NestedActions() {
      const anchorRef = useRef<HTMLButtonElement>(null);
      const [open, setOpen] = useState(false);
      return (
        <>
          <button ref={anchorRef} aria-label="Open nested actions" onClick={() => setOpen(true)}>
            Actions
          </button>
          <Popover
            open={open}
            onOpenChange={setOpen}
            anchorRef={anchorRef}
            ariaLabel="Nested actions"
          >
            <button aria-label="Nested action">Run</button>
          </Popover>
        </>
      );
    }

    function Scene() {
      const anchorRef = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button ref={anchorRef}>anchor</button>
          <Popover open onOpenChange={ownerClose} anchorRef={anchorRef} ariaLabel="Avatar menu">
            <AvatarLightbox
              src="/avatar.png"
              label="Wren"
              footerActions={<NestedActions />}
            >
              <span>avatar</span>
            </AvatarLightbox>
          </Popover>
        </>
      );
    }

    act(() => {
      renderer = create(<Scene />, { createNodeMock });
    });
    act(() => hostButton("Enlarge Wren avatar").props.onClick());
    act(() => hostButton("Open nested actions").props.onClick());
    expect(renderedDialogs()).toHaveLength(3);

    const nestedPanelNode = nodesByClass.get("ui-popover");
    activeElement = nestedPanelNode;
    act(() => dispatchDocument("mousedown", nestedPanelNode));
    expect(ownerClose).not.toHaveBeenCalled();
    expect(renderedDialogs()).toHaveLength(3);

    act(() => dispatchTab());
    expect(activeElement).toBe(nestedPanelNode);

    act(() => dispatchEscape());
    expect(ownerClose).not.toHaveBeenCalled();
    expect(renderedDialogs()).toHaveLength(2);

    act(() => dispatchEscape());
    expect(ownerClose).not.toHaveBeenCalled();
    expect(renderedDialogs()).toHaveLength(1);
  });

  test("an initially-open Popover still owns Escape ahead of the Modal", () => {
    const ownerClose = vi.fn();

    function InitiallyOpenActions() {
      const anchorRef = useRef<HTMLButtonElement>(null);
      const [open, setOpen] = useState(true);
      return (
        <>
          <button ref={anchorRef}>Actions</button>
          <Popover
            open={open}
            onOpenChange={setOpen}
            anchorRef={anchorRef}
            ariaLabel="Initially open actions"
          >
            <button>Run</button>
          </Popover>
        </>
      );
    }

    function Scene() {
      const anchorRef = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button ref={anchorRef}>anchor</button>
          <Popover open onOpenChange={ownerClose} anchorRef={anchorRef} ariaLabel="Avatar menu">
            <AvatarLightbox
              src="/avatar.png"
              label="Wren"
              footerActions={<InitiallyOpenActions />}
            >
              <span>avatar</span>
            </AvatarLightbox>
          </Popover>
        </>
      );
    }

    act(() => {
      renderer = create(<Scene />, { createNodeMock });
    });
    act(() => hostButton("Enlarge Wren avatar").props.onClick());
    expect(renderedDialogs()).toHaveLength(3);

    act(() => dispatchEscape());
    expect(ownerClose).not.toHaveBeenCalled();
    expect(renderedDialogs()).toHaveLength(2);
  });

  test("deep portal ownership propagates through a nested Popover", () => {
    const ownerClose = vi.fn();

    function NestedActions() {
      const anchorRef = useRef<HTMLButtonElement>(null);
      const [open, setOpen] = useState(false);
      return (
        <>
          <button ref={anchorRef} aria-label="Open nested actions" onClick={() => setOpen(true)}>
            Actions
          </button>
          <Popover
            open={open}
            onOpenChange={setOpen}
            anchorRef={anchorRef}
            ariaLabel="Nested actions"
          >
            <AvatarLightbox src="/finch.png" label="Finch">
              <span>finch</span>
            </AvatarLightbox>
          </Popover>
        </>
      );
    }

    function Scene() {
      const anchorRef = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button ref={anchorRef}>anchor</button>
          <Popover open onOpenChange={ownerClose} anchorRef={anchorRef} ariaLabel="Avatar menu">
            <AvatarLightbox
              src="/wren.png"
              label="Wren"
              footerActions={<NestedActions />}
            >
              <span>wren</span>
            </AvatarLightbox>
          </Popover>
        </>
      );
    }

    act(() => {
      renderer = create(<Scene />, { createNodeMock });
    });
    act(() => hostButton("Enlarge Wren avatar").props.onClick());
    act(() => hostButton("Open nested actions").props.onClick());
    act(() => hostButton("Enlarge Finch avatar").props.onClick());

    const popovers = renderer!.root.findAll(
      (node) =>
        node.type === "div" &&
        typeof node.props.className === "string" &&
        node.props.className.split(/\s+/).includes("ui-popover"),
    );
    expect(popovers).toHaveLength(2);
    expect(popovers.every((node) => node.props["data-covered"] === true)).toBe(true);
    expect(renderedDialogs()).toHaveLength(4);

    const deepestBackdropNode = nodesByClass.get("ui-modal-backdrop");
    act(() => dispatchDocument("mousedown", deepestBackdropNode));
    expect(ownerClose).not.toHaveBeenCalled();

    act(() => dispatchEscape());
    expect(ownerClose).not.toHaveBeenCalled();
    expect(renderedDialogs()).toHaveLength(3);
    const remainingPopovers = renderer!.root.findAll(
      (node) =>
        node.type === "div" &&
        typeof node.props.className === "string" &&
        node.props.className.split(/\s+/).includes("ui-popover"),
    );
    expect(remainingPopovers.filter((node) => node.props["data-covered"] === true)).toHaveLength(1);
  });

  test("a submenu that launches a Modal is covered with every ancestor", () => {
    const ownerClose = vi.fn();

    function SubmenuActions() {
      return (
        <PopoverSubmenu label="More">
          <AvatarLightbox src="/finch.png" label="Finch">
            <span>finch</span>
          </AvatarLightbox>
        </PopoverSubmenu>
      );
    }

    function Scene() {
      const anchorRef = useRef<HTMLButtonElement>(null);
      return (
        <>
          <button ref={anchorRef}>anchor</button>
          <Popover open onOpenChange={ownerClose} anchorRef={anchorRef} ariaLabel="Avatar menu">
            <AvatarLightbox
              src="/wren.png"
              label="Wren"
              footerActions={<SubmenuActions />}
            >
              <span>wren</span>
            </AvatarLightbox>
          </Popover>
        </>
      );
    }

    act(() => {
      renderer = create(<Scene />, { createNodeMock });
    });
    act(() => hostButton("Enlarge Wren avatar").props.onClick());
    const submenuTrigger = renderer!.root.find(
      (node) => node.type === "button" && node.props["aria-haspopup"] === "menu",
    );
    act(() => submenuTrigger.props.onClick());
    act(() => hostButton("Enlarge Finch avatar").props.onClick());

    const panels = renderer!.root.findAll(
      (node) =>
        node.type === "div" &&
        typeof node.props.className === "string" &&
        node.props.className.split(/\s+/).includes("ui-popover"),
    );
    expect(panels).toHaveLength(2);
    expect(panels.every((node) => node.props["data-covered"] === true)).toBe(true);
    expect(panels.every((node) => node.props.inert === true)).toBe(true);
    expect(
      panels.find((node) => node.props.className.includes("ui-popover-submenu"))?.props.style
        .visibility,
    ).toBe("hidden");

    act(() => dispatchEscape());
    expect(ownerClose).not.toHaveBeenCalled();
    expect(renderedDialogs()).toHaveLength(2);
    const visibleSubmenu = renderer!.root.find(
      (node) =>
        node.type === "div" &&
        typeof node.props.className === "string" &&
        node.props.className.split(/\s+/).includes("ui-popover-submenu"),
    );
    expect(visibleSubmenu.props["data-covered"]).toBeUndefined();
  });
});
