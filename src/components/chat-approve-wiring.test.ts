import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8");
const start = source.indexOf("async function sendApprovalAnswers(");
const end = source.indexOf("const transcriptHandlersRef =", start);
const submit = source.slice(start, end);

test("approval answers use the real send boundary with their own parent and no draft data", () => {
  assert.ok(start > 0 && end > start);
  assert.match(submit, /await sendRaw\(text, \[\], \[\], \{ parentTurnId: turnId \}/);
  assert.doesNotMatch(submit, /setInput|clearDraft|clearAttachments|draftInComposer|buildQuotedPrompt|intentFromSlash/);
  assert.match(submit, /onPersisted: \(\) => \{ persisted = true; \}/);
  assert.match(submit, /return persisted/);
});

test("memoized cards read the latest send callback and compare availability", () => {
  assert.match(source, /handlersRef\.current\.sendApprovalAnswers\(turn\.id, text\)/);
  assert.match(source, /prev\.approvalDisabledReason === next\.approvalDisabledReason/);
  assert.match(source, /currentSessionRef\.current === originSessionId/);
  assert.match(source, /!transcriptHandlersRef\.current\.approvalUnavailableReason\(turnId\)/);
});

test("card submission revalidates after the asynchronous runtime mutation boundary", () => {
  const sendRaw = source.slice(source.indexOf("const sendRaw = async ("), start);
  assert.ok(sendRaw.indexOf("await runtimeMutation") < sendRaw.indexOf("!submission.canSend()"));
  assert.ok(sendRaw.indexOf("!submission.canSend()") < sendRaw.indexOf('fetch("/api/chat/send"'));
  assert.match(sendRaw, /attentionSettlement\.markPersistenceConfirmed\(\);\s*submission\?\.onPersisted\(\)/);
});

test("streamed questions use confirmed store identity without replacing display ancestry", () => {
  assert.match(source, /const assistantTurn: Turn = \{\s*id: assistantId,\s*persistedTurnId: null/);
  assert.match(source, /persistedTurnId: ev\.persistedTurnId \?\? t\.persistedTurnId/);
  assert.match(source, /parentTurnId: turnsRef\.current\.find\(\(turn\) => turn\.id === opts\.parentTurnId\)\?\.persistedTurnId\s*\?\? opts\.parentTurnId/);
  assert.match(source, /turnsRef\.current\.find\(\(turn\) => turn\.id === turnId\)\?\.persistedTurnId === null/);
  assert.equal((source.match(/t\.persistedTurnId === null \? APPROVAL_RELOAD_REQUIRED : undefined/g) ?? []).length, 2);
  const route = readFileSync(new URL("../app/api/chat/send/route.ts", import.meta.url), "utf8");
  assert.equal((route.match(/await saveConversation\(conv\);\s*persistedTurnId = assistantTurnId;/g) ?? []).length, 3);
  assert.equal((route.match(/\.\.\.\(persistedTurnId \? \{ persistedTurnId \} : \{\}\)/g) ?? []).length, 3);
});

test("a waiting send follows the newest runtime save and drops a departed view", async () => {
  const start = source.indexOf("    while (runtimeMutationRef.current) {");
  const end = source.indexOf("    // A card may become stale", start);
  assert.ok(start >= 0 && end > start);
  // Exercise the actual pre-launch block with controlled promise settlement.
  const run = new Function("runtimeMutationRef", "viewMountedRef", "setError", `
    return (async () => {
      const currentDraftKeyRef = { current: "chat" };
      const scopedDraftKey = "chat", text = "saved";
      const readComposerDraft = () => text, writeComposerDraft = () => {}, announce = () => {};
      ${source.slice(start, end)}
      return "launch";
    })();
  `);
  for (const change of ["failed-newer-save", "departed-view"]) {
    const first = Promise.withResolvers<boolean>();
    const second = Promise.withResolvers<boolean>();
    const pending = { current: first.promise };
    const mounted = { current: true };
    const errors: string[] = [];
    const sending = run(pending, mounted, (message: string) => errors.push(message));
    if (change === "failed-newer-save") {
      pending.current = second.promise;
      first.resolve(true);
      await Promise.resolve();
      second.resolve(false);
    } else {
      mounted.current = false;
      first.resolve(true);
    }
    assert.equal(await sending, undefined);
    assert.equal(errors.length, change === "failed-newer-save" ? 1 : 0);
  }
});
