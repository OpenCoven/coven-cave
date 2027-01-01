import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { groupTranscriptTurns } from "@/lib/chat-transcript-groups";
import type { Turn } from "@/lib/chat-turn-state";
import { useChatFind, type UseChatFindParams } from "./use-chat-find";

vi.mock("@/lib/user-profile", () => ({ useUserProfile: () => null, userDisplayName: () => "You" }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const turn = (id: string, text: string): Turn => ({ id, role: "assistant", text, createdAt: "2026-05-01T00:00:00.000Z" });
const talk = [turn("one", "Plant the basil. Water the basil."), turn("two", "Nothing here."), turn("three", "Basil again.")];

let renderer: ReactTestRenderer;
let find: ReturnType<typeof useChatFind>;
let scrolledTo: string[];
const calls = { setTranscriptWindowStart: vi.fn(), updateFollowing: vi.fn(), setExpandedAvatarTurnId: vi.fn(), setFoldOpen: vi.fn(), captureReleasedScrollAnchor: vi.fn() };
const focusComposer = vi.fn();
const followingRef = { current: true };
const expandedAvatarTurnIdRef = { current: null as string | null };
const refs = {
  // The hook only looks a turn up in the list and focuses the message box.
  scrollRef: { current: { querySelector: (selector: string) => ({ scrollIntoView: () => scrolledTo.push(selector.split('"')[1]) }) } as unknown as HTMLDivElement },
  inputRef: { current: { focus: focusComposer } as unknown as HTMLTextAreaElement },
  followingRef, expandedAvatarTurnIdRef,
  transcriptWindowStartRef: { current: null }, returningPlaceRef: { current: null }, expandAnchorRef: { current: null }, pageDirectionRef: { current: null },
};

function Probe(props: Pick<UseChatFindParams, "sessionId" | "activePath" | "openFindQuery" | "openFindNonce">) {
  find = useChatFind({ ...props, ...refs, ...calls, groupedTurns: groupTranscriptTurns(props.activePath).groupedTurns });
  return null;
}
const element = (over: Partial<Parameters<typeof Probe>[0]> = {}) => createElement(Probe, { sessionId: "chat-1", activePath: talk, ...over });
const open = (over?: Parameters<typeof element>[0]) => act(() => { renderer = create(element(over)); });
const update = (over?: Parameters<typeof element>[0]) => act(() => renderer.update(element(over)));
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
function search(query: string) {
  act(() => { find.openFind(); find.setFindQuery(query); });
  wait(150);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { setTimeout, clearTimeout, cancelAnimationFrame: clearTimeout });
  vi.stubGlobal("requestAnimationFrame", (draw: () => void) => setTimeout(draw, 16));
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  scrolledTo = [];
  followingRef.current = true;
  expandedAvatarTurnIdRef.current = null;
  for (const mock of [...Object.values(calls), focusComposer]) mock.mockReset();
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a search waits for a pause in typing, then goes to the first match and stops following new text", () => {
  open();
  act(() => { find.openFind(); find.setFindQuery("basil"); });
  wait(149);
  expect(find.findHits).toHaveLength(0);
  wait(1);
  expect(find.findHits.map((hit) => hit.turnId)).toEqual(["one", "one", "three"]);
  expect(scrolledTo).toEqual(["one"]);
  expect(calls.updateFollowing).toHaveBeenCalledExactlyOnceWith(false);
});

test("Next and Previous visit every match and go round at the ends", () => {
  open();
  search("basil");
  act(() => find.findPrev());
  expect(find.findActiveIdx).toBe(2);
  act(() => find.findNext());
  expect(find.findActiveIdx).toBe(0);
  act(() => find.findNext());
  expect(find.findActiveIdx).toBe(1);
  expect(scrolledTo).toEqual(["one", "three", "one", "one"]);
});

test("text that arrives while finding adds matches without moving the reader", () => {
  open();
  search("basil");
  update({ activePath: [...talk, turn("four", "More basil.")] });
  expect(find.findHits).toHaveLength(4);
  expect(scrolledTo).toEqual(["one"]);
  act(() => find.selectFindHit(3));
  update({ activePath: talk });
  expect(find.findActiveIdx).toBe(2);
});

test("changing Match case searches again from the first match", () => {
  open();
  search("Basil");
  act(() => find.setFindMatchCase(true));
  expect(find.findHits.map((hit) => hit.turnId)).toEqual(["three"]);
  expect(scrolledTo).toEqual(["one", "three"]);
});

test("the match is marked briefly, and closing clears everything and returns to the message box", () => {
  open();
  search("basil");
  wait(20);
  expect(find.foundTurnId).toBe("one");
  wait(1_500);
  expect(find.foundTurnId).toBeNull();
  act(() => find.findNext());
  wait(20);
  act(() => find.closeFind());
  expect(find).toMatchObject({ findOpen: false, findQuery: "", findHits: [], foundTurnId: null });
  expect(focusComposer).toHaveBeenCalledOnce();
  search("basil");
  expect(scrolledTo).toEqual(["one", "one", "one"]);
});

test("a search handed over with a chat opens there once, and another chat starts clean", () => {
  open();
  update({ sessionId: "chat-2", openFindQuery: "  again ", openFindNonce: 1 });
  wait(150);
  expect(find).toMatchObject({ findOpen: true, findQuery: "again" });
  expect(scrolledTo).toEqual(["three"]);
  update({ sessionId: "chat-3", openFindQuery: "basil", openFindNonce: 1 });
  expect(find).toMatchObject({ findOpen: false, findQuery: "" });
});

test("only the plain find shortcut is taken, and Escape closes an open picture", () => {
  open();
  const key = (key: string, held: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean } = {}) => {
    const event = { key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...held, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    // The handler reads only the fields above.
    act(() => find.onChatSectionKeyDown(event as unknown as React.KeyboardEvent<HTMLElement>));
    return event.preventDefault.mock.calls.length + event.stopPropagation.mock.calls.length;
  };
  expect(key("f")).toBe(0);
  expect(key("f", { metaKey: true, shiftKey: true })).toBe(0);
  expect(find.findOpen).toBe(false);
  expect(key("F", { ctrlKey: true })).toBe(2);
  expect(find.findOpen).toBe(true);
  key("Escape");
  expect(calls.setExpandedAvatarTurnId).not.toHaveBeenCalled();
  expandedAvatarTurnIdRef.current = "one";
  key("Escape");
  expect(calls.setExpandedAvatarTurnId).toHaveBeenCalledExactlyOnceWith(null);
});
