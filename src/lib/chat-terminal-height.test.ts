// @ts-nocheck
import assert from "node:assert/strict";
import {
  CHAT_TERMINAL_HEIGHT_STORAGE_KEY,
  CHAT_TERMINAL_MIN_HEIGHT_PX,
  chatTerminalKeyHeight,
  chatTerminalRoom,
  clampChatTerminalHeight,
  clearChatTerminalHeight,
  defaultChatTerminalHeight,
  readChatTerminalHeight,
  writeChatTerminalHeight,
} from "./chat-terminal-height.ts";

// The composer always wins: the room is what is left after it (#7104 part 4).
assert.equal(chatTerminalRoom({ columnPx: 800, chromePx: 30, composerPx: 150 }), 524);
assert.equal(chatTerminalRoom({ columnPx: 200, chromePx: 30, composerPx: 150 }), 0, "never negative");

assert.equal(clampChatTerminalHeight(300, 524), 300);
assert.equal(clampChatTerminalHeight(5000, 524), 524, "a height from a bigger window fits this one");
assert.equal(clampChatTerminalHeight(10, 524), CHAT_TERMINAL_MIN_HEIGHT_PX);
assert.equal(clampChatTerminalHeight(300, 60), 60, "a room under the minimum still belongs to the composer");
assert.equal(clampChatTerminalHeight(300, null), 300, "unmeasured room does not clamp");

assert.equal(defaultChatTerminalHeight(1000), 300);
assert.equal(defaultChatTerminalHeight(200), 128);
assert.equal(defaultChatTerminalHeight(3000), 384);

const keys = (key: string, shiftKey = false) => chatTerminalKeyHeight({ key, shiftKey }, 200, 524);
assert.equal(keys("ArrowUp"), 216, "up makes a bottom panel taller");
assert.equal(keys("ArrowDown"), 184);
assert.equal(keys("ArrowUp", true), 264);
assert.equal(keys("Home"), CHAT_TERMINAL_MIN_HEIGHT_PX);
assert.equal(keys("End"), 524);
assert.equal(keys("a"), null, "other keys are left alone");

const store = new Map<string, string>();
const storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
};
assert.equal(readChatTerminalHeight(storage), null, "nothing chosen yet");
writeChatTerminalHeight(storage, 245.6);
assert.equal(store.get(CHAT_TERMINAL_HEIGHT_STORAGE_KEY), "246");
assert.equal(readChatTerminalHeight(storage), 246);
store.set(CHAT_TERMINAL_HEIGHT_STORAGE_KEY, "tall");
assert.equal(readChatTerminalHeight(storage), null, "a damaged value is ignored");
writeChatTerminalHeight(storage, 200);
clearChatTerminalHeight(storage);
assert.equal(readChatTerminalHeight(storage), null, "a reset forgets the height");
const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } };
assert.equal(readChatTerminalHeight(blocked), null);
writeChatTerminalHeight(blocked, 200);
clearChatTerminalHeight(blocked);
console.log("chat-terminal-height.test.ts: ok");
