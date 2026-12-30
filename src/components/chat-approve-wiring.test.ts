import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = [
  readFileSync(new URL("./chat-view/chat-send-controller.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-transcript.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-stream-events.ts", import.meta.url), "utf8"),
].join("\n");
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
  assert.match(source, /(?:handlersRef\.current\.sendApprovalAnswers|onSendApprovalAnswers)\(turn\.id, text\)/);
  assert.match(source, /transcriptHandlersRef\.current\.sendApprovalAnswers\(turnId, text\)/);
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
  const rowStart = source.indexOf("const renderTurn = (");
  const rowEnd = source.indexOf("const rows = renderGroups.map", rowStart);
  assert.ok(rowStart >= 0 && rowEnd > rowStart);
  assert.match(source.slice(rowStart, rowEnd), /t\.persistedTurnId === null \? APPROVAL_RELOAD_REQUIRED : undefined/);
  assert.match(source, /const row = renderTurn\(t, groupIndex, prev\)/);
  assert.match(source, /g\.turns\.map\(\(turn\) => renderTurn\(turn, groupIndex, previousTurn\(turn\)\)\)/);
  const route = [
    readFileSync(new URL("../app/api/chat/send/route.ts", import.meta.url), "utf8"),
    readFileSync(new URL("../app/api/chat/send/chat-send-post-turn.ts", import.meta.url), "utf8"),
    readFileSync(new URL("../app/api/chat/send/openclaw-chat-response.ts", import.meta.url), "utf8"),
  ].join("\n");
  assert.equal((route.match(/await saveConversation\(conv\);\s*persistedTurnId = assistantTurnId;/g) ?? []).length, 3);
  assert.equal((route.match(/\.\.\.\(persistedTurnId \? \{ persistedTurnId \} : \{\}\)/g) ?? []).length, 3);
});
