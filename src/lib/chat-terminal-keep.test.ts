// @ts-nocheck
import assert from "node:assert/strict";
import { chatTerminalKept, keepChatTerminal, resetChatTerminalKeepForTests } from "./chat-terminal-keep.ts";

// A shell opened from the chat footer is the person's: other views that share
// the `cave.rail.<session>` shell must not stop it (#7104 part 4).
const store = new Map<string, string>();
globalThis.window = { sessionStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) } };
assert.equal(chatTerminalKept("cave.rail.s1"), false);
keepChatTerminal("s1");
assert.equal(chatTerminalKept("cave.rail.s1"), true);
assert.equal(chatTerminalKept("cave.rail.s2"), false, "per chat");
assert.equal(chatTerminalKept("cave.code.s1.p1"), false, "a desk split is not the chat's shell");

// Desktop shells outlive a page reload, so the mark does too.
resetChatTerminalKeepForTests();
assert.equal(chatTerminalKept("cave.rail.s1"), true);
globalThis.window = { get sessionStorage() { throw new Error("blocked"); } };
resetChatTerminalKeepForTests();
assert.equal(chatTerminalKept("cave.rail.s1"), false);
keepChatTerminal("s3");
assert.equal(chatTerminalKept("cave.rail.s3"), true, "blocked storage still covers this page");
console.log("chat-terminal-keep.test.ts: ok");
