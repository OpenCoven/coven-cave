import assert from "node:assert/strict";
import { after, afterEach, mock, test } from "node:test";
import { memoryStorage } from "../../tests/fixtures/memory-storage.ts";
import type { GroupReply } from "./group-chat.ts";
import {
  deleteSharedGroup,
  listSharedGroups,
  loadSharedGroup,
  loadSharedGroupIds,
  rememberSharedGroups,
  reserveSharedGroupTurn,
} from "./group-chat-shared.ts";

const realStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
const useStorage = (storage: Storage) =>
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true });

afterEach(() => mock.restoreAll());
after(() => {
  if (realStorage) Object.defineProperty(globalThis, "localStorage", realStorage);
  else Reflect.deleteProperty(globalThis, "localStorage");
});

const signal = new AbortController().signal;
const answer = (body: object, status = 200) =>
  mock.method(globalThis, "fetch", async (_url: string, _init: RequestInit) => Response.json(body, { status }));

test("a refusal keeps its status and the server's reason", async () => {
  answer({ ok: false, error: "Shared Group Chat is available from this desktop." }, 403);
  await assert.rejects(listSharedGroups(signal), {
    name: "SharedGroupError",
    status: 403,
    message: "Shared Group Chat is available from this desktop.",
  });
});

test("an answer that is not a success is never taken for a room", async () => {
  answer({ ok: false }, 200);
  await assert.rejects(loadSharedGroup("room", signal), { message: "Group Chat is unavailable." });
  answer({ ok: true, revision: 4 }, 500);
  await assert.rejects(deleteSharedGroup("room", 3), { status: 500 });
});

test("a room id cannot add to the request address", async () => {
  const fetched = answer({ ok: true });
  await loadSharedGroup("a&id=b#c", signal);
  const url = new URL(String(fetched.mock.calls[0].arguments[0]), "http://cave.test");
  assert.deepEqual(url.searchParams.getAll("id"), ["a&id=b#c"]);
});

test("reserving a turn sends who should reply, not the replies so far", async () => {
  const fetched = answer({ ok: true, revision: 5, replies: [] });
  const user = { id: "turn", role: "user" as const, text: "Hello", createdAt: "2026-06-15T12:00:00.000Z" };
  const reply: GroupReply = {
    id: "reply", role: "assistant", familiarId: "sage", replyTo: "turn", sessionId: "session",
    text: "half a reply", status: "streaming", createdAt: "2026-06-15T12:00:01.000Z",
  };
  assert.equal((await reserveSharedGroupTurn("room", 4, user, [reply])).revision, 5);
  const init = fetched.mock.calls[0].arguments[1];
  assert.equal(init?.method, "POST");
  assert.deepEqual(JSON.parse(String(init?.body)), {
    action: "reserve-turn", id: "room", revision: 4, user,
    recipients: [{ replyId: "reply", familiarId: "sage" }],
  });
});

test("remembered rooms survive a reload, and damaged or blocked storage reads as none", () => {
  const saved = new Map<string, string>();
  useStorage(memoryStorage(saved));
  assert.deepEqual(loadSharedGroupIds(), []);
  rememberSharedGroups(new Set(["one", "two"]));
  assert.deepEqual(loadSharedGroupIds(), ["one", "two"]);

  for (const key of saved.keys()) saved.set(key, "{broken");
  assert.deepEqual(loadSharedGroupIds(), []);

  const blocked = () => { throw new Error("storage is blocked"); };
  useStorage({ ...memoryStorage(), getItem: blocked, setItem: blocked });
  assert.doesNotThrow(() => rememberSharedGroups(["one"]));
  assert.deepEqual(loadSharedGroupIds(), []);
});
