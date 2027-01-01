import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";

const home = await mkdtemp(path.join(os.tmpdir(), "conversation-search-"));
const saved = { COVEN_HOME: process.env.COVEN_HOME, COVEN_CAVE_HOME: process.env.COVEN_CAVE_HOME };
process.env.COVEN_HOME = home;
process.env.COVEN_CAVE_HOME = path.join(home, "cave");
const { clearConversationSearchCaches, searchConversations } = await import("./cave-conversations-search.ts");
const { CONV_DIR } = await import("./cave-conversations-types.ts");
assert.ok(CONV_DIR.startsWith(home));

const file = (id: string) => path.join(CONV_DIR, `${id}.json`);
const save = (id: string, ...texts: string[]) => writeFile(file(id), JSON.stringify({
  sessionId: id, updatedAt: "2026-06-11T01:00:00.000Z", turns: texts.map((text) => ({ role: "user", text })),
}));
const found = async (query: string) => (await searchConversations(query)).map((hit) => hit.sessionId);

beforeEach(async () => {
  clearConversationSearchCaches();
  await rm(CONV_DIR, { recursive: true, force: true });
  await mkdir(CONV_DIR, { recursive: true });
});
test.after(async () => {
  clearConversationSearchCaches();
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await rm(home, { recursive: true, force: true });
});

test("a deleted chat stops turning up in search", async () => {
  await save("kept", "the garden plan");
  await save("gone", "the garden gate");
  assert.deepEqual(await found("garden"), ["gone", "kept"]);
  await rm(file("gone"));
  assert.deepEqual(await found("garden"), ["kept"]);
});

test("search signs are looked for as written", async () => {
  await save("quoted", 'she said "hello there" twice');
  await save("plain", "she said hello there");
  await save("percent", "we are 50% done");
  await save("number", "we are 500 strong");
  assert.deepEqual(await found('"hello there"'), ["quoted"]);
  assert.deepEqual(await found("50%"), ["percent"]);
  assert.deepEqual(await found("hello OR strong"), []);
});

test("a phrase is not matched across two messages", async () => {
  await save("split", "ends with blue", "moon starts here");
  await save("joined", "a blue moon");
  assert.deepEqual(await found("blue moon"), ["joined"]);
});

test("a chat too large to search is passed over without hiding the others", async () => {
  await save("huge", `needle ${"x".repeat(2 * 1024 * 1024)}`);
  await save("small", "needle");
  assert.deepEqual(await found("needle"), ["small"]);
});
