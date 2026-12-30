import assert from "node:assert/strict";
import test from "node:test";
import { forgetReadingPlace, readReadingPlace, resolveReadingTurn, saveReadingPlace, type ReadingPlace } from "./chat-reading-place.ts";

const place = (over: Partial<ReadingPlace> = {}): ReadingPlace =>
  ({ turnId: "t2", index: 1, offset: -120, foldOpen: false, seenTurnId: "t3", seenLength: 40, ...over });
const path = (...ids: string[]) => ids.map((id) => ({ id }));

test("each chat keeps its own place until it is forgotten", () => {
  saveReadingPlace("a", place());
  saveReadingPlace("b", place({ offset: 8 }));
  assert.equal(readReadingPlace("a")?.offset, -120);
  assert.equal(readReadingPlace("b")?.offset, 8);
  forgetReadingPlace("a");
  assert.equal(readReadingPlace("a"), null);
  assert.equal(readReadingPlace("b")?.offset, 8);
});

test("the oldest places are dropped, so a long day of chats stays small", () => {
  for (let i = 0; i < 260; i += 1) saveReadingPlace(`many-${i}`, place());
  assert.equal(readReadingPlace("many-0"), null);
  assert.ok(readReadingPlace("many-259"));
});

test("a place waits for its message, and gives up only when the chat has loaded without it", () => {
  assert.equal(resolveReadingTurn(place(), [], false), undefined, "still loading");
  assert.equal(resolveReadingTurn(place(), path("other-chat-turn"), false), undefined, "the last chat's messages never match");
  assert.equal(resolveReadingTurn(place(), path("t1", "t2", "t3"), false), "t2");
  assert.equal(resolveReadingTurn(place(), path("t1"), true), null, "the message is gone");
});

test("a message that got a new id when its reply was saved is found by its position", () => {
  assert.equal(resolveReadingTurn(place(), path("t1", "saved-t2", "saved-t3"), true), "saved-t2");
});
