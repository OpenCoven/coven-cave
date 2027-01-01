/**
 * Behavior/source pins for the compose-instance nonce that fixes the
 * null→null navigation race (Task 1 final gap).
 *
 * Race: user opens compose A → then compose B before A sends.  Both have
 * sessionId=null, so ChatView's sessionId-diff guard never fires.  A's late
 * session event would promote into B.
 *
 * Fix: ChatRouter owns a monotonically increasing `composeInstance` nonce.
 * Every explicit new-blank-compose transition increments it; session promotion
 * (null→sessionId) does not.  ChatView clears displayedCreationRunIdRef when
 * the nonce changes, revoking A's ownership for B.
 */
import { readChatViewSource } from "./chat-view/chat-view-source.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement, useLayoutEffect, useRef, useState } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";

const routerSource = readFileSync(new URL("./chat-router.tsx", import.meta.url), "utf8");
const viewSource = readChatViewSource();

// ── 1. ChatRouter owns the nonce ─────────────────────────────────────────────

assert.match(
  routerSource,
  /const \[composeInstance, setComposeInstance\] = useState\(0\)/,
  "ChatRouter must declare a composeInstance nonce as state (starts at 0)",
);

// ── 2. Imperative newChat increments the nonce ───────────────────────────────

const newChatImperative =
  routerSource.match(/newChat: \([\s\S]*?\) => \{[\s\S]*?\},\s*openSession/)?.[0] ?? "";

assert.ok(newChatImperative.length > 0, "newChat imperative handler must be present");

assert.match(
  newChatImperative,
  /advanceComposeInstance\(\)/,
  "imperative newChat must increment composeInstance before opening the compose view",
);

// ── 3. ChatList onNewChat increments ─────────────────────────────────────────

const chatListOnNewChat =
  routerSource.match(/onNewChat=\{\(projectRoot, familiarId, runtimeHost\) => \{[\s\S]*?\}\}/)?.[0] ?? "";

assert.ok(chatListOnNewChat.length > 0, "ChatList onNewChat handler must be present in router");

assert.match(
  chatListOnNewChat,
  /advanceComposeInstance\(\)/,
  "ChatList onNewChat must increment composeInstance",
);

// ── 4. ChatProjectSidebar delegates to shell New, with a safe fallback ───────

// The project-grouped rail is retired (cave-fh9so); its new-chat handler moved
// intact onto ChatList's own onNewChat, which is the path the router keeps.
const sidebarOnNewChat =
  routerSource.match(/onNewChat=\{\(projectRoot, familiarId, runtimeHost\) => \{[\s\S]*?\n        \}\}/)?.[0] ?? "";

assert.ok(sidebarOnNewChat.length > 0, "the list's onNewChat handler must be present in router");

assert.match(
  sidebarOnNewChat,
  /if \(onRequestNewChat\) \{\s*onRequestNewChat\(\);\s*return;/,
  "ChatProjectSidebar onNewChat must delegate to shell-owned New when wired",
);

assert.match(
  sidebarOnNewChat,
  /advanceComposeInstance\(\)/,
  "ChatProjectSidebar fallback onNewChat must increment composeInstance",
);

// ── 5. Familiar-switch increments when creating a new null-session compose ───

const familiarSwitchEffect =
  routerSource.match(/useEffect\(\(\) => \{[\s\S]*?\}, \[advanceComposeInstance, familiar\?\.id, browseScope\]\);/)?.[0] ?? "";

assert.ok(familiarSwitchEffect.length > 0, "familiar-switch effect must be present");

assert.match(
  familiarSwitchEffect,
  /advanceComposeInstance\(\)/,
  "familiar-switch must increment composeInstance when creating a new null-session compose",
);

assert.match(
  familiarSwitchEffect,
  /viewRef\.current/,
  "familiar-switch must read viewRef.current to detect whether a new compose will be opened",
);

assert.match(
  familiarSwitchEffect,
  /currentView\.kind === "chat"[\s\S]*?currentView\.familiarId !== nextFamiliarId/,
  "familiar-switch increments only when switching to a different familiar while already in chat mode",
);

// ── 6. Session promotion does NOT increment the nonce ────────────────────────

const sessionStartedHandler =
  routerSource.match(/onSessionStarted=\{\(request\) => \{[\s\S]*?\}\}/)?.[0] ?? "";

assert.ok(sessionStartedHandler.length > 0, "onSessionStarted handler must be present in router");

assert.doesNotMatch(
  sessionStartedHandler,
  /advanceComposeInstance/,
  "session promotion (onSessionStarted) must NOT increment composeInstance — the stream must survive the null→sessionId transition",
);

// ── 7. Voice-session discard increments (returns to a fresh compose) ─────────

const voiceDiscardHandler =
  routerSource.match(/onVoiceSessionDiscarded=\{\(removedSessionId\) => \{[\s\S]*?\}\}/)?.[0] ?? "";

assert.ok(voiceDiscardHandler.length > 0, "onVoiceSessionDiscarded handler must be present in router");

assert.match(
  voiceDiscardHandler,
  /advanceComposeInstance\(\)/,
  "onVoiceSessionDiscarded must increment composeInstance (discarded voice chat → new blank compose)",
);

// ── 8. Voice-session creation does NOT increment ─────────────────────────────

const voiceCreatedHandler =
  routerSource.match(/onVoiceSessionCreated=\{\(sid\) => \{[\s\S]*?\}\}/)?.[0] ?? "";

assert.ok(voiceCreatedHandler.length > 0, "onVoiceSessionCreated handler must be present in router");

assert.doesNotMatch(
  voiceCreatedHandler,
  /advanceComposeInstance/,
  "onVoiceSessionCreated must NOT increment composeInstance — it is a promotion, not a new compose",
);

// ── 9. Primary ChatView is keyed by composeInstance ───────────────────────────

const primaryChatViewRendering =
  routerSource.match(/<ChatView(?![A-Za-z])[\s\S]*?key=\{`[^`]*composeInstance[^`]*`\}[\s\S]*?\/>/)?.[0] ?? "";

assert.ok(
  primaryChatViewRendering.length > 0,
  "Primary ChatView must have a key prop that includes composeInstance so it remounts on nonce change",
);

// ── 10. Session promotion does NOT cause a remount ─────────────────────────────

assert.doesNotMatch(
  primaryChatViewRendering,
  /key=\{[^}]*sessionId[^}]*\}/,
  "ChatView key must not include sessionId — session promotion (null→assigned) must not remount",
);

assert.match(
  primaryChatViewRendering,
  /key=\{`chat-compose-\$\{viewComposerDraftKey\}-\$\{composeInstance\}`\}/,
  "The primary ChatView key must name the stable compose lineage rather than using an opaque numeric key",
);

// ── 11. Changing the compose key unmounts all old local state synchronously ───

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const mountedInstances: Array<{
  label: string;
  transcript: string[];
  stream: { aborted: boolean };
}> = [];
const unmountedInstances: string[] = [];

function StatefulChatViewProbe({ label }: { label: string }) {
  const [transcript] = useState([label]);
  const stream = useRef({ aborted: false });

  useLayoutEffect(() => {
    mountedInstances.push({ label, transcript, stream: stream.current });
    return () => {
      stream.current.aborted = true;
      unmountedInstances.push(label);
    };
  }, []);

  return createElement("div", null, transcript.join(""));
}

let renderer!: ReactTestRenderer;
await act(async () => {
  renderer = create(createElement(StatefulChatViewProbe, {
    key: "chat-compose-1",
    label: "old transcript",
  }));
});
const oldInstance = mountedInstances[0];

await act(async () => {
  renderer.update(createElement(StatefulChatViewProbe, {
    key: "chat-compose-2",
    label: "fresh transcript",
  }));
});

assert.deepEqual(unmountedInstances, ["old transcript"], "null→null compose key change unmounts the old ChatView");
assert.equal(oldInstance.stream.aborted, true, "old ChatView stream cleanup runs during keyed replacement");
assert.deepEqual(
  mountedInstances[1]?.transcript,
  ["fresh transcript"],
  "the replacement ChatView starts with isolated transcript state",
);

await act(async () => {
  renderer.update(createElement(StatefulChatViewProbe, {
    key: "chat-compose-2",
    label: "ordinary active-session rerender",
  }));
});

assert.deepEqual(
  unmountedInstances,
  ["old transcript"],
  "an ordinary rerender in the same compose lineage does not remount ChatView",
);
assert.deepEqual(
  mountedInstances[1]?.transcript,
  ["fresh transcript"],
  "ordinary active-session rerenders retain the current transcript",
);

await act(async () => renderer.unmount());

// ── 12. ChatView carries the nonce as promotion provenance ────────────────────

assert.match(
  viewSource,
  /composeInstance\?: number[\s\S]*?onSessionStarted\?: \(request: ChatSessionPromotionRequest\)/,
  "ChatView's promotion callback must carry the compose nonce with the expected session identity",
);

// ── 13. viewRef kept in sync ──────────────────────────────────────────────────

assert.match(
  routerSource,
  /const viewRef = useRef<View>\(view\)/,
  "ChatRouter must declare viewRef to track the current view without stale closures",
);

assert.match(
  routerSource,
  /const composeInstanceRef = useRef\(composeInstance\)[\s\S]*?composeInstanceRef\.current = next;[\s\S]*?setComposeInstance\(next\)/,
  "composeInstanceRef must advance synchronously before rendering the next compose",
);

console.log("chat-compose-instance.test.ts: ok");
