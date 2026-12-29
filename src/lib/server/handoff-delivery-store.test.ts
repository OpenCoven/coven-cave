import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";

const home = await mkdtemp(path.join(tmpdir(), "cave-handoff-store-"));
process.env.COVEN_HOME = path.join(home, "coven");
process.env.COVEN_CAVE_HOME = path.join(home, "cave");
const file = path.join(process.env.COVEN_CAVE_HOME, "handoff-deliveries.json");

const {
  claimHandoffDelivery, listHandoffDeliveries, parseHandoffDeliveriesBackup, releaseHandoffDelivery, restoreHandoffDeliveries,
} = await import("./handoff-delivery-store.ts");
const { saveConversation } = await import("../cave-conversations.ts");

const key = { digest: "d1", familiarId: "echo", projectRoot: "/work/cave" };
const anotherProcess = process.pid + 100_000;
const entry = (over: Record<string, unknown> = {}) => ({
  ...key, sessionId: "chat-original", reservedAt: new Date().toISOString(), pid: anotherProcess, ...over,
});
const seed = (...deliveries: unknown[]) => writeFile(file, JSON.stringify({ version: 1, deliveries }));
const saveChat = (sessionId: string) => saveConversation({
  sessionId, familiarId: "echo", harness: "codex", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  turns: [{ id: "u1", role: "user", text: "Handoff", createdAt: new Date().toISOString() }], activeLeafId: "u1",
} as Parameters<typeof saveConversation>[0]);

beforeEach(async () => {
  await rm(process.env.COVEN_CAVE_HOME!, { recursive: true, force: true });
  await mkdir(process.env.COVEN_CAVE_HOME!, { recursive: true });
});
after(() => rm(home, { recursive: true, force: true }));

test("a saved chat is found again after a restart, however the folder is written", async () => {
  await seed(entry({ reservedAt: "2026-01-01T00:00:00.000Z" }));
  await saveChat("chat-original");
  for (const projectRoot of ["/work/cave", "/work/cave/"]) {
    const claim = await claimHandoffDelivery({ ...key, projectRoot }, () => assert.fail("nothing may start"));
    assert.deepEqual(claim, { kind: "delivered", sessionId: "chat-original", sentAt: "2026-01-01T00:00:00.000Z" });
  }
});

test("a chat another Cave is starting right now counts as delivered", async () => {
  await seed(entry());
  const claim = await claimHandoffDelivery(key, () => assert.fail("nothing may start"));
  assert.equal(claim.kind, "delivered");
  assert.equal(claim.sessionId, "chat-original");
});

test("a start that died before anything was saved can be sent again", async () => {
  await seed(entry({ reservedAt: new Date(Date.now() - 5 * 60_000).toISOString() }));
  assert.deepEqual(await listHandoffDeliveries("d1"), []);
  const begun: string[] = [];
  const claim = await claimHandoffDelivery(key, (sessionId) => { begun.push(sessionId); return true; });
  assert.equal(claim.kind, "claimed");
  assert.deepEqual(begun, [claim.sessionId]);
  const stored = JSON.parse(await readFile(file, "utf8"));
  assert.equal(stored.deliveries.length, 1, "the dead reservation is replaced, not kept beside the new one");
});

test("giving back a reservation never forgets a chat that was saved", async () => {
  await seed(entry());
  await saveChat("chat-original");
  await releaseHandoffDelivery("chat-original");
  assert.equal((await listHandoffDeliveries("d1")).length, 1);
});

test("an unreadable record refuses instead of guessing", async () => {
  await writeFile(file, "{ not json");
  await assert.rejects(claimHandoffDelivery(key, () => assert.fail("nothing may start")));
  assert.equal(await readFile(file, "utf8"), "{ not json");
});

test("restoring an older backup keeps deliveries made since", async () => {
  await seed(entry({ sessionId: "chat-newer" }), entry({ digest: "d2", sessionId: "chat-second" }));
  const backup = parseHandoffDeliveriesBackup(Buffer.from(JSON.stringify({
    version: 1, deliveries: [entry({ sessionId: "chat-older" }), entry({ digest: "d0", sessionId: "chat-zero" })],
  })));
  await restoreHandoffDeliveries(backup);
  const stored = JSON.parse(await readFile(file, "utf8")).deliveries.map((item: { sessionId: string }) => item.sessionId);
  assert.deepEqual(stored.sort(), ["chat-newer", "chat-second", "chat-zero"]);
});

test("a damaged backup is refused before anything is restored", () => {
  for (const bad of ["nope", "{}", JSON.stringify({ version: 1, deliveries: [{ digest: "d1" }] })]) {
    assert.throws(() => parseHandoffDeliveriesBackup(Buffer.from(bad)), /handoff deliveries are invalid/);
  }
});
