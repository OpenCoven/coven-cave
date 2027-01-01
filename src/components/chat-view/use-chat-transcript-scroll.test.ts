import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { groupTranscriptTurns } from "@/lib/chat-transcript-groups";
import type { Turn } from "@/lib/chat-turn-state";
import type { ChatHistoryState } from "@/lib/chat/history-load";
import { useChatTranscriptScroll } from "./use-chat-transcript-scroll";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ROW = 200;
const turn = (id: string, text = id): Turn => ({ id, role: "assistant", text, createdAt: "2026-12-07T10:00:00.000Z" });
const chat = (count: number, name = "turn") => Array.from({ length: count }, (_, index) => turn(`${name}-${index}`));

/** A 400px view over messages 200px tall, moved only by scrollTop. */
class Scroller extends EventTarget {
  scrollTop = 0;
  clientHeight = 400;
  clientWidth = 300;
  /** Space above the first message, such as an image that loads late. */
  above = 0;
  turns: Turn[] = [];
  get scrollHeight() { return this.above + this.turns.length * ROW; }
  getBoundingClientRect() { return { top: 0, bottom: this.clientHeight }; }
  querySelectorAll() {
    return this.turns.map(({ id }, index) => ({
      dataset: { turnId: id },
      isConnected: true,
      getBoundingClientRect: () => {
        const top = this.above + index * ROW - this.scrollTop;
        return { top, bottom: top + ROW };
      },
    }));
  }
  querySelector(selector: string) {
    return this.querySelectorAll().find((row) => selector.includes(`"${row.dataset.turnId}"`)) ?? null;
  }
}

let renderer: ReactTestRenderer;
let scroller: Scroller;
let resized: () => void;
let frames: Map<number, () => void>;
let hook: ReturnType<typeof useChatTranscriptScroll>;
const announce = vi.fn();
const scrollRef: { current: HTMLDivElement | null } = { current: null };
const threadRef = { current: null };
const session = { current: null as string | null };
const path = { current: [] as Turn[] };
const groupCount = { current: 0 };

function Chat({ id, turns, historyState }: { id: string; turns: Turn[]; historyState: ChatHistoryState }) {
  const { groupedTurns } = groupTranscriptTurns(turns);
  session.current = id;
  path.current = turns;
  groupCount.current = groupedTurns.length;
  hook = useChatTranscriptScroll({
    sessionId: id, turns, activePath: turns, groupedTurns, historyState, scrollRef, threadRef,
    currentSessionRef: session, activePathRef: path, transcriptGroupCountRef: groupCount, announce,
  });
  return null;
}

const settle = () => act(() => {
  const due = [...frames.values()];
  frames.clear();
  for (const frame of due) frame();
});
/** Chats keep their reading place after they close, so each test opens its own. */
function show(id: string, turns: Turn[], historyState: ChatHistoryState = "loaded") {
  scroller.turns = turns;
  const element = createElement(Chat, { id, turns, historyState });
  act(() => { if (renderer) renderer.update(element); else renderer = create(element); });
}
function open(id: string, turns: Turn[]) {
  show(id, [], "loading");
  show(id, turns);
  settle();
}
const scrollUpTo = (top: number) => act(() => {
  scroller.dispatchEvent(Object.assign(new Event("wheel"), { deltaY: -10 }));
  scroller.scrollTop = top;
  scroller.dispatchEvent(new Event("scroll"));
});

beforeEach(() => {
  scroller = new Scroller();
  scrollRef.current = scroller as unknown as HTMLDivElement;
  frames = new Map();
  let nextFrame = 1;
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  vi.stubGlobal("requestAnimationFrame", (frame: () => void) => { frames.set(nextFrame, frame); return nextFrame++; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resized = callback; }
    observe() {}
    disconnect() {}
  });
  announce.mockClear();
});
afterEach(() => {
  act(() => renderer.unmount());
  renderer = undefined as unknown as ReactTestRenderer;
  vi.unstubAllGlobals();
});

test("a chat opens at its newest message and stays there as it grows", () => {
  show("grow", chat(5));
  settle();
  expect(scroller.scrollTop).toBe(1000);
  scroller.above = 300;
  act(() => resized());
  settle();
  expect(scroller.scrollTop).toBe(1300);
  expect(hook.following).toBe(true);
});

test("scrolling up stops the chat from pulling back down, and reports new replies until the bottom is reached", () => {
  show("scroll", chat(5));
  settle();
  scrollUpTo(200);
  expect(hook.following).toBe(false);
  expect(hook.newResponseContent).toBe(false);

  show("scroll", [...chat(4), turn("turn-4", "turn-4 and more")]);
  settle();
  expect(scroller.scrollTop).toBe(200);
  expect(hook.newResponseContent).toBe(true);

  act(() => {
    scroller.scrollTop = 600;
    scroller.dispatchEvent(new Event("scroll"));
  });
  expect(hook.following).toBe(true);
  expect(hook.newResponseContent).toBe(false);
});

test("an image that loads above the reader does not move the message they are on", () => {
  show("image", chat(5));
  settle();
  scrollUpTo(250);
  scroller.above = 120;
  act(() => resized());
  settle();
  expect(scroller.scrollTop).toBe(370);
});

test("a long chat is read a page at a time, and says so only when the page changes", () => {
  show("pages", chat(100));
  act(() => hook.pageTranscript(1));
  expect(announce).not.toHaveBeenCalled();
  expect(hook.following).toBe(true);

  act(() => hook.pageTranscript(-1));
  expect(hook.transcriptWindowStart).toBe(0);
  expect(hook.following).toBe(false);
  act(() => hook.pageTranscript(-1));
  expect(announce.mock.calls).toEqual([["Showing earlier turns."]]);

  act(() => hook.pageTranscript(1));
  expect(hook.transcriptWindowStart).toBe(40);
  expect(announce).toHaveBeenLastCalledWith("Showing newer turns.");
});

test("coming back to a chat returns to the message being read, once it has loaded", () => {
  show("a", chat(6, "a"));
  settle();
  scrollUpTo(450);
  act(() => hook.toggleFold());
  open("b", chat(4, "b"));
  expect(hook.following).toBe(true);
  expect(hook.foldOpen).toBe(false);
  expect(scroller.scrollTop).toBe(800);

  show("a", [], "loading");
  expect(hook.following).toBe(false);
  show("a", chat(6, "a"));
  expect(scroller.scrollTop).toBe(450);
  expect(hook.foldOpen).toBe(true);
  expect(hook.newResponseContent).toBe(false);
});

test("a chat left at its newest message, or whose message is gone, opens at the bottom", () => {
  show("c", chat(6, "c"));
  settle();
  scrollUpTo(450);
  open("d", chat(4, "d"));
  open("c", chat(2, "other"));
  expect(hook.following).toBe(true);
  expect(scroller.scrollTop).toBe(400);

  open("d", chat(4, "d"));
  expect(hook.following).toBe(true);
  expect(scroller.scrollTop).toBe(800);
});
