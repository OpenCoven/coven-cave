import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationFile } from "../cave-conversations.ts";
import { deliverDirectChatHandoff } from "./direct-chat-handoff.ts";

const input = { sourceSessionId: "source", familiarId: "echo", projectId: "cave", brief: "  Review 📝\r\n\r\nDo not trim.\n " };

function store() {
  const records = new Map<string, ConversationFile>();
  let writes = 0;
  let tail = Promise.resolve();
  const deps = {
    lock<T>(_id: string, run: () => Promise<T>) {
      const next = tail.then(run);
      tail = next.then(() => undefined, () => undefined);
      return next;
    },
    load: async (id: string) => records.get(id) ?? null,
    save: async (conversation: ConversationFile) => {
      writes++;
      records.set(conversation.sessionId, conversation);
    },
    authorize: async () => ({ root: "/scratch/project", harness: "codex" }),
  };
  return { records, deps, writes: () => writes };
}

test("concurrent approval retries return the same verified receipt and write once", async () => {
  const { deps, records, writes } = store();
  const [first, second] = await Promise.all([
    deliverDirectChatHandoff(deps, input),
    deliverDirectChatHandoff(deps, input),
  ]);
  assert.deepEqual(first, second);
  assert.equal(writes(), 1);
  const conversation = records.get(first.sessionId)!;
  assert.equal(conversation.familiarId, input.familiarId);
  assert.equal(conversation.runtime, "local:/scratch/project");
  assert.equal(conversation.turns.length, 1);
  assert.equal(conversation.turns[0].id, first.turnId);
  assert.equal(conversation.turns[0].text, input.brief);
});

test("authorization failure cannot create a destination transcript", async () => {
  const { deps, writes } = store();
  await assert.rejects(deliverDirectChatHandoff({ ...deps, authorize: async () => { throw new Error("denied"); } }, input), /denied/);
  assert.equal(writes(), 0);
});

test("a write without a readable destination transcript cannot issue a receipt", async () => {
  const { deps } = store();
  await assert.rejects(deliverDirectChatHandoff({ ...deps, save: async () => {} }, input), /Could not verify/);
});

test("changing the reviewed brief, project, or destination requires a new delivery", async () => {
  const { deps, writes } = store();
  const receipts = await Promise.all([
    input,
    { ...input, brief: `${input.brief}\n` },
    { ...input, projectId: "other" },
    { ...input, familiarId: "nova" },
  ].map((item) => deliverDirectChatHandoff(deps, item)));
  assert.equal(new Set(receipts.map(({ sessionId }) => sessionId)).size, 4);
  assert.equal(writes(), 4);
});
