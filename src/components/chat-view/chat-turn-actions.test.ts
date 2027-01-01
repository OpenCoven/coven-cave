import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { APPROVE_MISSION_MESSAGE } from "@/lib/auto-mission-approval";
import type { Turn } from "@/lib/chat-turn-state";
import { createChatTurnActions, type ChatTurnActionsContext } from "./chat-turn-actions";

type Context = ChatTurnActionsContext;
type KeyEvent = Parameters<Context["handleMenuKey"]>[0];

const turn = (id: string, role: Turn["role"], over: Partial<Turn> = {}): Turn =>
  ({ id, role, text: `${role} ${id}`, createdAt: "2026-05-01T00:00:00.000Z", ...over });
const ASK = turn("u1", "user", { parentId: "root", text: "Write the notes" });
const ANSWER = turn("a1", "assistant", { parentId: "u1" });

afterEach(() => { vi.unstubAllGlobals(); });

function chat(over: Partial<Context> = {}) {
  const log: string[] = [];
  const note = (name: string) => (...args: unknown[]) => { log.push([name, ...args].map((part) => typeof part === "string" ? part : JSON.stringify(part)).join(" ")); };
  const state = { input: over.input ?? "", branch: undefined as string | null | undefined };
  const sendRaw = vi.fn<Context["sendRaw"]>(async () => {});
  const enqueueMessage = vi.fn<Context["enqueueMessage"]>();
  const transcript: { current: Context["transcriptHandlersRef"]["current"] | null } = { current: null };
  const context: Context = {
    familiar: { id: "nova", display_name: "Nova", role: "Builder" }, familiars: [], sessionId: "s/1", session: null,
    activePath: [ASK, ANSWER], activeLeafId: "a1", turnsRef: { current: [ASK, ANSWER] },
    currentSessionRef: { current: "s/1" }, familiarIdRef: { current: "nova" }, currentDraftKeyRef: { current: "draft" }, scopedDraftKey: "draft",
    projectLaunchRef: { current: { ready: true, message: "", root: "/work" } }, inputRef: { current: null }, fileInputRef: { current: null },
    abortRef: { current: null }, modelStateRef: { current: null }, prefillUndoRef: { current: null },
    get transcriptHandlersRef() { return { get current() { assert(transcript.current); return transcript.current; } }; },
    input: "",
    setInput: (next) => { state.input = typeof next === "function" ? next(state.input) : next; },
    attachments: [], attachmentsReading: false, mentionedFiles: [], mentionsPending: false, mentionRoot: "/work", mentionOpen: false,
    mentionMatches: [], mentionActiveIdx: 0, setMentionIdx() {}, setMentionDismissed() {}, setMentionedFiles() {}, selectMention() {},
    replyTarget: null, setReplyTarget: note("reply to"), pendingBranchParent: undefined,
    setPendingBranchParent: (next) => { state.branch = typeof next === "function" ? next(state.branch) : next; },
    busy: false, historyState: "loaded", flowBackedSession: false, planSelected: false, projectLaunchReady: true, projectLaunchMessage: "Choose a project.",
    requestProjectRoot: "/work", resolvedProjectId: null, runtimeHost: null, modelState: null, thinkingEffort: "medium", responseSpeed: "balanced",
    modelControls: {}, effectivePermissionMode: "full", recommendedNextPath: null,
    reflecting: false, setReflecting() {}, setReflectError() {}, setThreadSignalReport() {}, reflectTranscript: "",
    voiceCallPending: false, setVoiceCallOpen: note("voice open"), setVoiceCallPending: note("voice pending"),
    deleting: false, setDeleting: note("deleting"), archiving: false, setArchiving: note("archiving"),
    familiarDrag: null, setFamiliarDrag() {}, setDropHover() {}, promotableFamiliarIds: [],
    setError: note("error"), setProjectRootRequired() {}, firstUseEnsureIntroduction: () => true, announce: note("say"), raiseDebugError() {},
    updateFollowing() {}, schedulePin() {}, clearDraft: note("draft cleared"), clearAttachments() {}, clearDraftNotices() {}, forgetRuledOutModes() {},
    pushHistory() {}, resetPromptEnhance() {}, intentFromSlash: () => false, cancelSend: note("stopped"), enqueueMessage, sendRaw,
    handleMenuKey: () => false, handleArrowKey: () => false, freezeComposeContext() {}, promoteDraft: note("open chat"),
    onSessionsChanged: note("list changed"), onSessionsDeleted: note("gone"), onSessionRemoved: note("removed"), onBack: note("back"),
    ...over,
  };
  const actions = createChatTurnActions(context);
  transcript.current = { siblingsFor: () => ({ siblings: [], index: 0 }), switchBranch: async () => {}, continueStoppedReply() {}, ...actions };
  return { actions, log, state, sendRaw, enqueueMessage };
}

function reply(body: unknown, status = 200) {
  const request = vi.fn<typeof fetch>(async () => Response.json(body, { status }));
  vi.stubGlobal("fetch", request);
  return request;
}

for (const [why, over] of [
  ["chat access was lost", { historyState: "denied" }],
  ["the copy is offline", { historyState: "offline" }],
  ["the chat belongs to a Flow", { flowBackedSession: true }],
  ["no project is chosen", { projectLaunchReady: false }],
  ["an attachment is still being read", { attachmentsReading: true }],
  ["there is nothing to send", { input: "  " }],
] satisfies [string, Partial<Context>][]) {
  test(`nothing is sent and the draft stays when ${why}`, async () => {
    const { actions, sendRaw, state, log } = chat({ input: "Keep me", ...over });
    await actions.send();
    assert.equal(sendRaw.mock.calls.length, 0);
    assert.equal(state.input, "input" in over ? over.input : "Keep me");
    assert(!log.includes("draft cleared"));
  });
}

test("a message sent while a reply runs waits its turn under that reply", async () => {
  const { actions, sendRaw, enqueueMessage, state } = chat({
    busy: true, input: "stop using tabs in @a.ts", mentionedFiles: ["a.ts", "removed.ts"],
  });
  await actions.send();
  assert.equal(sendRaw.mock.calls.length, 0);
  const [queued] = enqueueMessage.mock.calls[0];
  assert.equal(queued.text, "stop using tabs in @a.ts");
  assert.equal(queued.options?.parentTurnId, "a1");
  assert.deepEqual(queued.mentionedFiles, ["a.ts"]);
  assert.equal(state.input, "");
});

test("typing just a stop word stops the running reply instead of queueing", async () => {
  const { actions, enqueueMessage, log } = chat({ busy: true, input: "Stop!" });
  await actions.send();
  assert.equal(enqueueMessage.mock.calls.length, 0);
  assert(log.includes("stopped"));
});

test("a plan is asked for read-only, and approving a mission is not turned into a plan", async () => {
  const { actions, sendRaw } = chat({ planSelected: true, input: "Move the store" });
  await actions.send();
  const [text, , , options, controls] = sendRaw.mock.calls[0];
  assert.notEqual(text, "Move the store");
  assert(text.endsWith("Move the store"));
  assert.equal(options?.draftText, "Move the store");
  assert.equal(controls?.permissionMode, "read");
  actions.approveAutoMission();
  assert.equal(sendRaw.mock.calls[1][0], APPROVE_MISSION_MESSAGE);
  assert.equal(sendRaw.mock.calls[1][4], undefined);
});

test("only the latest finished reply can be regenerated, from the question it answered", () => {
  const { actions, sendRaw } = chat();
  actions.regenerateFor(ANSWER)?.();
  const [text, , , options] = sendRaw.mock.calls[0];
  assert.equal(text, "Write the notes");
  assert.equal(options?.parentTurnId, "root");
  assert.equal(actions.regenerateFor(ASK), undefined);
  assert.equal(actions.regenerateFor({ ...ANSWER, pending: true }), undefined);
  assert.equal(chat({ busy: true }).actions.regenerateFor(ANSWER), undefined);
  assert.equal(chat({ activePath: [ASK, ANSWER, turn("u2", "user")] }).actions.regenerateFor(ANSWER), undefined);
  assert.equal(chat({ activePath: [ANSWER] }).actions.regenerateFor(ANSWER), undefined);
});

test("editing the last question branches from it, and never replaces a draft", () => {
  const first = chat();
  first.actions.editTurnInComposer(ASK);
  assert.deepEqual(first.state, { input: "Write the notes", branch: "root" });
  const later = chat({ input: "My draft", activePath: [ASK, ANSWER, turn("u2", "user")] });
  later.actions.editTurnInComposer(ASK);
  assert.deepEqual(later.state, { input: "My draft", branch: undefined });
});

test("answers to an approval request only count once they are saved", async () => {
  const { actions, sendRaw } = chat();
  sendRaw.mockImplementation(async (_text, _files, _mentions, options, _controls, _retry, submission) => {
    assert.equal(options?.parentTurnId, "a1");
    if (submission?.canSend()) submission.onPersisted();
  });
  assert.deepEqual(await actions.sendApprovalAnswers("a1", "Yes"), { ok: true });
  sendRaw.mockImplementation(async () => {});
  assert.equal((await actions.sendApprovalAnswers("a1", "Yes")).ok, false);
});

test("answers are refused when the request is no longer the one waiting", async () => {
  const cases: [Partial<Context>, string, RegExp][] = [
    [{}, "u1", /earlier turn/],
    [{ busy: true }, "a1", /current response/],
    [{ historyState: "offline" }, "a1", /Reconnect/],
    [{ turnsRef: { current: [ASK, { ...ANSWER, persistedTurnId: null }] } }, "a1", /Reload this chat/],
  ];
  for (const [over, id, why] of cases) {
    const { actions, sendRaw } = chat(over);
    const result = await actions.sendApprovalAnswers(id, "Yes");
    assert.match(result.ok ? "" : result.error, why);
    assert.equal(sendRaw.mock.calls.length, 0);
  }
});

test("a chat leaves the screen only after it is really deleted", async () => {
  const request = reply({ ok: false, error: "The chat is in use." }, 409);
  const kept = chat();
  await kept.actions.deleteChat();
  assert.deepEqual(kept.log, ["deleting true", "error null", "error The chat is in use.", "deleting false"]);
  request.mockImplementation(async () => Response.json({ ok: true }));
  const removed = chat();
  await removed.actions.deleteChat();
  assert.equal(request.mock.calls[1][0], "/api/chat/conversation/s%2F1");
  assert.deepEqual(removed.log.slice(2), ['gone ["s/1"]', "removed s/1 deleted", "back s/1", "deleting false"]);
});

test("archiving leaves the chat and restoring stays in it", async () => {
  reply({ ok: true });
  const archived = chat();
  await archived.actions.setChatArchived(true);
  assert(archived.log.includes("removed s/1 archived") && archived.log.includes("back s/1"));
  const restored = chat();
  await restored.actions.setChatArchived(false);
  assert(restored.log.includes("list changed"));
  assert(!restored.log.some((line) => line.startsWith("back") || line.startsWith("removed")));
});

test("a voice chat that starts after the person moved to another familiar does not take over", async () => {
  reply({ ok: true, sessionId: "voice-1" });
  const stayed = chat({ sessionId: null });
  await stayed.actions.openVoiceCall();
  assert(stayed.log.includes("open chat voice-1"));
  const moved = chat({ sessionId: null, familiarIdRef: { current: "echo" } });
  await moved.actions.openVoiceCall();
  assert(!moved.log.includes("open chat voice-1"));
  assert.equal(moved.log.at(-1), "voice pending false");
});

test("Enter sends, but not while a word is being composed or with Shift", () => {
  const press = (over: Partial<KeyEvent>, composing = false) => {
    const { actions, sendRaw } = chat({ input: "Hello" });
    const event = { key: "Enter", shiftKey: false, metaKey: false, ctrlKey: false, nativeEvent: { isComposing: composing }, preventDefault() {}, ...over };
    actions.onComposerKey(event as KeyEvent);
    return sendRaw.mock.calls.length;
  };
  assert.equal(press({}), 1);
  assert.equal(press({}, true), 0);
  assert.equal(press({ shiftKey: true }), 0);
});
