import assert from "node:assert/strict";
import test from "node:test";
import { newChatRecents } from "./new-chat-recents.ts";
import type { SessionRow } from "./types.ts";

const chat = (id: string, title: string, familiarId = "nova") => ({ id, title, familiarId }) as SessionRow;
const shown = (chats: ReturnType<typeof chat>[], limit = 5) => newChatRecents(chats, limit).map((r) => [r.session.id, r.earlier]);

test("chats with the same name and familiar fold into the newest", () => {
  assert.deepEqual(shown([chat("3", "Daily check"), chat("2", " daily CHECK "), chat("1", "Daily check")]), [["3", 2]]);
});

test("the same name with another familiar stays separate", () => {
  assert.deepEqual(shown([chat("2", "Daily check"), chat("1", "Daily check", "sage")]), [["2", 0], ["1", 0]]);
});

test("chats nobody has named never fold", () => {
  assert.deepEqual(shown([chat("4", "New chat"), chat("3", "New chat"), chat("2", ""), chat("1", "")]).length, 4);
});

test("repeats past the limit still count", () => {
  assert.deepEqual(shown([chat("3", "A"), chat("2", "B"), chat("1", "A")], 1), [["3", 1]]);
});
