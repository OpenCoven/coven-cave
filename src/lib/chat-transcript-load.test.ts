import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { pendingHistorySystemTurns, startChatTranscriptLoad } from "./chat-transcript-load.ts";

test("pending history may retain informational notices, but not replace sends, edits or resets", () => {
  const user = { role: "user", text: "Saved question" };
  const assistant = { role: "assistant", text: "Saved answer" };
  const help = { role: "system", text: "Local help" };
  const painted = [user, assistant];
  assert.deepEqual(pendingHistorySystemTurns(painted, painted), []);
  assert.deepEqual(pendingHistorySystemTurns(painted, [...painted, help]), [help]);
  assert.equal(pendingHistorySystemTurns(painted, [...painted, { role: "user", text: "New send" }]), null);
  assert.equal(pendingHistorySystemTurns(painted, [user, { ...assistant, text: "Edited answer" }]), null);
  assert.equal(pendingHistorySystemTurns(painted, []), null);
  assert.equal(pendingHistorySystemTurns([], []), null, "clear during an initially empty load remains a reset");
});

test("network starts immediately alongside cache and never awaits slow decryption", async () => {
  const order: string[] = [];
  const cache = Promise.withResolvers<string | null>();
  const network = Promise.withResolvers<string | null>();
  const painted: string[] = [];
  const load = startChatTranscriptLoad({
    loadNetwork: () => { order.push("network"); return network.promise; },
    loadDurable: () => { order.push("cache"); return cache.promise; },
    onPendingDurable: (payload) => painted.push(payload),
  });
  assert.deepEqual(order, ["network", "cache"]);
  network.resolve("fresh");
  assert.equal(await load.network, "fresh");
  cache.resolve("old");
  assert.equal(await load.durable, "old");
  assert.deepEqual(painted, [], "late offline data never overwrites network truth");
});

test("fast durable cache paints once while network is pending", async () => {
  const cache = Promise.withResolvers<string | null>();
  const network = Promise.withResolvers<string | null>();
  const painted: string[] = [];
  const load = startChatTranscriptLoad({
    loadNetwork: () => network.promise,
    loadDurable: () => cache.promise,
    onPendingDurable: (payload) => painted.push(payload),
  });
  cache.resolve("durable");
  await load.durable;
  assert.deepEqual(painted, ["durable"]);
  network.resolve("fresh");
  assert.equal(await load.network, "fresh");
});

test("network failure settles promptly and durable stays available for explicit fallback", async () => {
  const cache = Promise.withResolvers<string | null>();
  const network = Promise.withResolvers<string | null>();
  const painted: string[] = [];
  const load = startChatTranscriptLoad({
    loadNetwork: () => network.promise,
    loadDurable: () => cache.promise,
    onPendingDurable: (payload) => painted.push(payload),
  });
  const rejection = assert.rejects(load.network, /offline/);
  network.reject(new Error("offline"));
  await rejection;
  cache.resolve("saved");
  assert.equal(await load.durable, "saved");
  assert.deepEqual(painted, [], "failure also closes automatic cache painting");
});

test("cache failure cannot fail successful network history", async () => {
  const load = startChatTranscriptLoad({
    loadNetwork: async () => "fresh",
    loadDurable: async () => { throw new Error("decrypt"); },
    onPendingDurable: () => assert.fail("no valid cache"),
  });
  assert.equal(await load.network, "fresh");
  assert.equal(await load.durable, null);
});

test("caller ownership guards can refuse cache paint after a live generation or switch", async () => {
  for (const reason of ["live", "switched"]) {
    const cache = Promise.withResolvers<string | null>();
    const network = Promise.withResolvers<string | null>();
    let ownsHistory = true;
    const painted: string[] = [];
    const load = startChatTranscriptLoad({
      loadNetwork: () => network.promise,
      loadDurable: () => cache.promise,
      onPendingDurable: (payload) => { if (ownsHistory) painted.push(payload); },
    });
    ownsHistory = false;
    cache.resolve("stale");
    await load.durable;
    assert.deepEqual(painted, [], reason);
    network.resolve("fresh");
    await load.network;
  }
});

test("ChatView binds saved-history loading to current owner refs and keeps all reset surfaces fenced", () => {
  const source = readFileSync(new URL("../components/chat-view.tsx", import.meta.url), "utf8");
  const historySource = readFileSync(new URL("../components/chat-view/use-chat-history.ts", import.meta.url), "utf8");
  const slashSource = readFileSync(new URL("../components/chat-view/chat-slash-commands.ts", import.meta.url), "utf8");
  const parsed = ts.createSourceFile("chat-view.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const parsedHistory = ts.createSourceFile("use-chat-history.ts", historySource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const parsedSlash = ts.createSourceFile("chat-slash-commands.ts", slashSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let effect: ts.Block | undefined;
  let effectFile: ts.SourceFile = parsedHistory;
  let resets = 0;
  function visit(node: ts.Node, file: ts.SourceFile) {
    if ((file === parsed || file === parsedHistory) && ts.isCallExpression(node) && node.expression.getText(file) === "useEffect") {
      const callback = node.arguments[0];
      if (callback && ts.isArrowFunction(callback) && ts.isBlock(callback.body) && callback.body.statements.some(statement =>
        ts.isReturnStatement(statement) && statement.expression && ts.isCallExpression(statement.expression) && statement.expression.expression.getText(file) === "startChatHistoryLoad"
      )) {
        effect = callback.body;
        effectFile = file;
      }
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken && node.left.getText(file) === "transcriptResetRevisionRef.current") resets += 1;
    ts.forEachChild(node, (child) => visit(child, file));
  }
  visit(parsed, parsed);
  visit(parsedHistory, parsedHistory);
  visit(parsedSlash, parsedSlash);
  assert.ok(effect, "the admitted history effect delegates to the coordinator");
  assert.equal(resets, 4, "the three explicit clear surfaces and access invalidation fence pending history");
  const start = effect.statements.findIndex(statement => ts.isVariableStatement(statement) && statement.declarationList.declarations.some(declaration => declaration.name.getText(effectFile) === "endThreadSpan"));
  assert.ok(start >= 0, "the owning view starts the existing thread-open span");
  const body = ts.transpile(effect.statements.slice(start).map(statement => statement.getText(effectFile)).join("\n"), { target: ts.ScriptTarget.ESNext });
  const turnsRef = { current: [{ id: "saved" }] };
  const resetRef = { current: 7 };
  const sources = { loadNetwork: () => Promise.resolve(null) };
  let invalidateListener: ((change: { sessionId?: string; reason: string }) => void) | undefined;
  let captured: Record<string, unknown> | undefined;
  const cleanup = () => {};
  const spanCalls: string[] = [];
  let settled = 0;
  let active = false;
  const setters = Array.from({ length: 5 }, () => () => {});
  const keepLiveSession = () => true;
  const observed: unknown[] = [];
  const completedRuns: string[] = [];
  const run = new Function("startChatHistoryLoad", "sessionId", "isThreadSwitch", "flowBackedSession", "chatHistorySources", "turnsRef", "transcriptResetRevisionRef", "readLiveChatGeneration", "isLiveSnapshotActive", "keepLiveSession", "setTurns", "setActiveLeafId", "setHistoryState", "setLinkedContext", "setFlowTranscriptFallback", "startSpan", "THREAD_OPEN_SPAN", "markStartupSettled", "subscribeChatAccessInvalidation", "setObservedRun", "releaseObservedQueue", "queuedMessagesRef", body);
  const returned = run((options: Record<string, unknown>) => { captured = options; return cleanup; }, "chat", true, false, sources, turnsRef, resetRef,
    (id: string) => { assert.equal(id, "chat"); return active ? {} : null; }, () => active, keepLiveSession, ...setters,
    (name: string) => { spanCalls.push(name); return () => { spanCalls.push("painted"); }; }, "chat:thread-open", () => { settled += 1; },
    (listener: typeof invalidateListener) => { invalidateListener = listener; return cleanup; },
    (run: unknown) => observed.push(run), (id: string) => completedRuns.push(id), { current: [{ observedRunId: "owned-run" }] });
  assert.equal(returned, cleanup, "React cleanup fences the delegated loader");
  assert.equal(captured?.sessionId, "chat");
  assert.equal(captured?.isThreadSwitch, true);
  assert.equal(captured?.flowBackedSession, false);
  const boundSources = captured?.sources as typeof sources & {
    subscribeInvalidation: import("./chat/history-load.ts").ChatHistorySources["subscribeInvalidation"];
  };
  assert.equal(boundSources.loadNetwork, sources.loadNetwork, "transport identity remains unchanged");
  const invalidations: string[] = [];
  assert.equal(boundSources.subscribeInvalidation("chat", (reason) => invalidations.push(reason)), cleanup);
  invalidateListener?.({ sessionId: "other", reason: "denied" });
  assert.deepEqual(invalidations, [], "foreign-session invalidation is ignored");
  invalidateListener?.({ sessionId: "chat", reason: "missing" });
  invalidateListener?.({ reason: "policy" });
  invalidateListener?.({ sessionId: "chat", reason: "denied" });
  assert.deepEqual(invalidations, ["missing", "policy", "denied"], "the owner injects scoped invalidation without importing runtime state into history");
  const view = captured?.view as import("./chat/history-load.ts").ChatHistoryView;
  view.setFollowingRun({ runId: "owned-run" });
  view.setFollowingRun(null);
  assert.deepEqual(observed, [{ sessionId: "chat", runId: "owned-run" }, null]);
  assert.equal(view.hasQueuedReplyForRun?.("owned-run"), true);
  assert.equal(view.hasQueuedReplyForRun?.("other-run"), false);
  view.onFollowedReply("owned-run");
  assert.deepEqual(completedRuns, ["owned-run"]);
  assert.equal(view.readTurns(), turnsRef.current);
  const next = [{ id: "new", role: "user" as const, text: "New", createdAt: "2026-10-05T00:00:00.000Z" }];
  view.syncTurns(next);
  assert.equal(turnsRef.current, next);
  resetRef.current += 1;
  assert.equal(view.readResetRevision(), 8, "reads live reset ownership rather than a snapshot");
  assert.equal(view.hasLiveGeneration(), false);
  active = true;
  assert.equal(view.hasLiveGeneration(), true);
  assert.equal(view.keepLiveSession, keepLiveSession);
  assert.deepEqual([view.setTurns, view.setActiveLeafId, view.setState, view.setContext, view.setFallback], setters);
  view.onPaint();
  assert.deepEqual(spanCalls, ["chat:thread-open", "painted"]);
  assert.equal(settled, 1);
});

test("ChatView keeps Stop and automatic follow-ups bound to the observed run", async () => {
  const source = readFileSync(new URL("../components/chat-view.tsx", import.meta.url), "utf8");
  const parsed = ts.createSourceFile("chat-view.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  function binding(name: string, scope: Record<string, unknown>) {
    let initializer: ts.Expression | undefined;
    function visit(node: ts.Node) {
      if (ts.isVariableDeclaration(node) && node.name.getText(parsed) === name) initializer = node.initializer;
      else ts.forEachChild(node, visit);
    }
    visit(parsed);
    assert.ok(initializer);
    const expression = ts.transpile(`const fn = ${initializer.getText(parsed)};`, { target: ts.ScriptTarget.ESNext });
    return new Function(...Object.keys(scope), expression + "\nreturn fn;")(...Object.values(scope));
  }

  const requests: unknown[] = [];
  const scope = { followingRun: true, observedRun: { sessionId: "shared", runId: "A" as string | null },
    stopKeysRef: { current: { sessionId: "shared", runId: "B" } },
    abortRef: { current: new AbortController() }, announce: () => {},
    fetch: async (_url: string, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      return Response.json({ stopped: false });
    } };
  binding("cancelSend", scope)();
  scope.observedRun.runId = null;
  binding("cancelSend", scope)();
  assert.deepEqual(requests, [{ runId: "A" }]);
  assert.equal(scope.abortRef.current.signal.aborted, false);

  const sent: string[] = [];
  const queuedMessagesRef = { current: [
    { id: "first", observedRunId: "A" }, { id: "second", observedRunId: "A" },
    { id: "replacement", observedRunId: "B" },
  ] };
  const queueScope = { queuedMessagesRef, setQueuedMessages: () => {},
    useCallback: (fn: unknown) => fn,
    sendQueuedMessageRef: { current: (message: { id: string }) => sent.push(message.id) } };
  const drainNextQueuedMessage = binding("drainNextQueuedMessage", queueScope);
  const release = binding("releaseObservedQueue", { ...queueScope, drainNextQueuedMessage });
  drainNextQueuedMessage();
  release("C");
  assert.deepEqual(sent, []);
  release("A");
  assert.deepEqual(sent, ["first"]);
  drainNextQueuedMessage();
  drainNextQueuedMessage();
  assert.deepEqual(sent, ["first", "second"]);
  release("B");
  assert.deepEqual(sent, ["first", "second", "replacement"]);
});
