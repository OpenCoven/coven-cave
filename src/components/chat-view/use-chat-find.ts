"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from "react";
import type { TranscriptGroup } from "@/lib/chat-transcript-groups";
import type { Turn } from "@/lib/chat-turn-state";
import { chatTranscriptWindowForTurn } from "@/lib/chat-transcript-window";
import { chatTurnVisibleText } from "@/lib/chat-rendered-text";
import { findTranscriptHits } from "@/lib/transcript-find";
import { useUserProfile, userDisplayName } from "@/lib/user-profile";

export interface UseChatFindParams {
  sessionId: string | null;
  activePath: Turn[];
  groupedTurns: readonly TranscriptGroup[];
  openFindQuery?: string;
  openFindNonce?: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  followingRef: MutableRefObject<boolean>;
  transcriptWindowStartRef: RefObject<number | null>;
  returningPlaceRef: MutableRefObject<unknown>;
  expandAnchorRef: MutableRefObject<number | null>;
  pageDirectionRef: MutableRefObject<-1 | 1 | null>;
  expandedAvatarTurnIdRef: RefObject<string | null>;
  setExpandedAvatarTurnId: (id: string | null) => void;
  setFoldOpen: (open: boolean) => void;
  setTranscriptWindowStart: (start: number | null) => void;
  updateFollowing: (next: boolean) => void;
  captureReleasedScrollAnchor: () => void;
}

export function useChatFind({
  sessionId,
  activePath,
  groupedTurns,
  openFindQuery,
  openFindNonce,
  scrollRef,
  inputRef,
  followingRef,
  transcriptWindowStartRef,
  returningPlaceRef,
  expandAnchorRef,
  pageDirectionRef,
  expandedAvatarTurnIdRef,
  setExpandedAvatarTurnId,
  setFoldOpen,
  setTranscriptWindowStart,
  updateFollowing,
  captureReleasedScrollAnchor,
}: UseChatFindParams) {
  // ── In-transcript find (CHAT-D9-04) ────────────────────────────────────
  // Turn-level find: case-insensitive substring over each turn's VISIBLE
  // text. `m` counts matching TURNS (honest scope — intra-turn highlighting
  // inside sanitized rendered HTML is deferred render-pipeline surgery).
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findDebouncedQuery, setFindDebouncedQuery] = useState("");
  const [findActiveIdx, setFindActiveIdx] = useState(0);
  const [findFocusNonce, setFindFocusNonce] = useState(0);
  // Sticky across open/close and across sessions, the way an editor's find
  // toggles behave — you set them because of how you search, not because of
  // what you are searching.
  const [findMatchCase, setFindMatchCase] = useState(false);
  const [findWholeWord, setFindWholeWord] = useState(false);
  // Turn id flashed with the cave-turn-found highlight after a jump.
  const [foundTurnId, setFoundTurnId] = useState<string | null>(null);
  const foundClearTimerRef = useRef<number | null>(null);
  const foundFrameRef = useRef<number | null>(null);
  const [pendingFindJump, setPendingFindJump] = useState<{ turnId: string; sessionId: string | null | undefined } | null>(null);
  const lastJumpedQueryRef = useRef("");

  const clearFoundHighlightTimer = useCallback(() => {
    if (foundFrameRef.current !== null) {
      window.cancelAnimationFrame(foundFrameRef.current);
      foundFrameRef.current = null;
    }
    if (foundClearTimerRef.current !== null) {
      window.clearTimeout(foundClearTimerRef.current);
      foundClearTimerRef.current = null;
    }
  }, []);

  // Debounce the query ~150ms so matching doesn't churn per keystroke.
  useEffect(() => {
    if (!findOpen) return;
    const timer = window.setTimeout(() => setFindDebouncedQuery(findQuery), 150);
    return () => window.clearTimeout(timer);
  }, [findOpen, findQuery]);

  // Recompute on (debounced) query change AND on turns change while open —
  // a streaming chunk can create or grow a matching turn. The band lists every
  // OCCURRENCE, so this is hit-level: two hits in one turn are two rows and
  // two Next presses, which is what a reader scanning the list expects.
  const findHits = useMemo(() => {
    if (!findOpen) return [];
    return findTranscriptHits(
      activePath.map((t) => ({
        id: t.id,
        role: t.role,
        // Match the exact prose projection used by the transcript, excluding
        // reasoning and every non-visible control marker.
        text: chatTurnVisibleText(t),
      })),
      findDebouncedQuery,
      { matchCase: findMatchCase, wholeWord: findWholeWord },
    );
  }, [findOpen, findDebouncedQuery, findMatchCase, findWholeWord, activePath]);

  // Keep the active pointer in bounds when the match set shrinks.
  useEffect(() => {
    setFindActiveIdx((i) => (findHits.length === 0 ? 0 : Math.min(i, findHits.length - 1)));
  }, [findHits]);

  const jumpToFindMatch = useCallback(
    (idx: number, matches: readonly { turnId: string }[]) => {
      const id = matches[idx]?.turnId;
      if (!id) return;
      const targetWindow = chatTranscriptWindowForTurn(groupedTurns, id, transcriptWindowStartRef.current);
      if (!targetWindow) return;
      setFindActiveIdx(idx);
      // A find jump is explicit navigation away from the tail — release the
      // stream follow-pin (CHAT-D10-01) so the next SSE chunk doesn't yank
      // the reader back to the bottom.
      if (followingRef.current) updateFollowing(false);
      returningPlaceRef.current = null;
      expandAnchorRef.current = null;
      pageDirectionRef.current = null;
      setFoldOpen(true);
      setTranscriptWindowStart(targetWindow.start);
      setPendingFindJump({ turnId: id, sessionId });
    },
    [expandAnchorRef, followingRef, groupedTurns, pageDirectionRef, returningPlaceRef, sessionId, setFoldOpen, setTranscriptWindowStart, transcriptWindowStartRef, updateFollowing],
  );

  // The selected bounded window must commit BEFORE resolving its DOM node.
  // Opening find alone never expands or moves the transcript.
  useLayoutEffect(() => {
    if (!pendingFindJump) return;
    setPendingFindJump(null);
    if (pendingFindJump.sessionId !== sessionId) return;
    const id = pendingFindJump.turnId;
    const el = scrollRef.current?.querySelector<HTMLElement>(
      `[data-turn-id="${CSS.escape(id)}"]`,
    );
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "auto" });
    captureReleasedScrollAnchor();
    clearFoundHighlightTimer();
    setFoundTurnId(null);
    foundFrameRef.current = requestAnimationFrame(() => {
      setFoundTurnId(id);
      foundFrameRef.current = null;
    });
    foundClearTimerRef.current = window.setTimeout(() => {
      setFoundTurnId(null);
      foundClearTimerRef.current = null;
    }, 1500);
  }, [pendingFindJump, sessionId, captureReleasedScrollAnchor, clearFoundHighlightTimer, scrollRef]);

  useEffect(() => () => clearFoundHighlightTimer(), [clearFoundHighlightTimer]);

  // A fresh (debounced) query jumps to its first matching turn. Guarded by
  // ref so turns-driven recomputes (e.g. streaming) never re-trigger a jump.
  // Toggling Match case / Whole word re-runs the search, so it must re-jump
  // too — the key includes them, otherwise flipping a toggle leaves you parked
  // on a hit that the new options no longer produce.
  // Layout phase, not passive (#6173): the jump must commit its selected
  // window before the browser delivers a scroll event queued against the old
  // tail. A passive effect let that event land first and page the transcript
  // back to the tail, so the first hit's turn was never mounted.
  useLayoutEffect(() => {
    if (!findOpen) return;
    const key = [findMatchCase ? "c" : "", findWholeWord ? "w" : "", findDebouncedQuery].join("|");
    if (key === lastJumpedQueryRef.current) return;
    if (findHits.length > 0) {
      lastJumpedQueryRef.current = key;
      jumpToFindMatch(0, findHits);
    } else {
      lastJumpedQueryRef.current = "";
      setFindActiveIdx(0);
    }
  }, [findOpen, findDebouncedQuery, findMatchCase, findWholeWord, findHits, jumpToFindMatch]);

  // The band names who said each hit, so it needs the operator's display name
  // the same way the transcript rows do.
  const findOperatorName = userDisplayName(useUserProfile()?.profile);

  const findNext = useCallback(() => {
    if (findHits.length === 0) return;
    jumpToFindMatch((findActiveIdx + 1) % findHits.length, findHits);
  }, [findActiveIdx, findHits, jumpToFindMatch]);

  const findPrev = useCallback(() => {
    if (findHits.length === 0) return;
    jumpToFindMatch((findActiveIdx - 1 + findHits.length) % findHits.length, findHits);
  }, [findActiveIdx, findHits, jumpToFindMatch]);

  const selectFindHit = useCallback(
    (idx: number) => jumpToFindMatch(idx, findHits),
    [findHits, jumpToFindMatch],
  );

  const openFind = useCallback(() => {
    setFindOpen(true);
    setFindFocusNonce((n) => n + 1);
  }, []);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    setFindQuery("");
    setFindDebouncedQuery("");
    lastJumpedQueryRef.current = "";
    setFindActiveIdx(0);
    clearFoundHighlightTimer();
    setFoundTurnId(null);
    setPendingFindJump(null);
    // Esc hands focus back to the composer.
    inputRef.current?.focus();
  }, [clearFoundHighlightTimer, inputRef]);

  // Reset find when switching sessions — match indices are per-transcript.
  useEffect(() => {
    setFindOpen(false);
    setFindQuery("");
    setFindDebouncedQuery("");
    lastJumpedQueryRef.current = "";
    setFindActiveIdx(0);
    clearFoundHighlightTimer();
    setFoundTurnId(null);
    setPendingFindJump(null);
  }, [clearFoundHighlightTimer, sessionId]);

  // Open in-thread find on a query handed in from a ⌘K Conversations hit. Keyed
  // on the nonce so it fires once per request, and declared AFTER the session
  // reset above so it wins when both run on the same session switch. The find
  // effect then auto-scrolls to the first match once the transcript loads.
  const openFindNonceRef = useRef(0);
  useEffect(() => {
    if (!openFindNonce || openFindNonce === openFindNonceRef.current) return;
    openFindNonceRef.current = openFindNonce;
    const q = (openFindQuery ?? "").trim();
    if (!q) return;
    setFindOpen(true);
    setFindQuery(q);
  }, [openFindNonce, openFindQuery]);

  // ⌘F/Ctrl+F is scoped to the chat section via this React keydown handler
  // on the section root — NOT a window-level listener — so ChatList's ⌘F
  // (session search) and browser-native find elsewhere keep working.
  const onChatSectionKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLElement>) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        // Stop the event short of window so a co-mounted ChatList (its ⌘F
        // session-search listener lives on window) can't steal focus while
        // the user is finding inside this chat.
        e.stopPropagation();
        openFind();
      }
      if (e.key === "Escape" && expandedAvatarTurnIdRef.current) {
        setExpandedAvatarTurnId(null);
      }
    },
    [expandedAvatarTurnIdRef, openFind, setExpandedAvatarTurnId],
  );

  return {
    findOpen,
    findQuery,
    setFindQuery,
    findDebouncedQuery,
    findActiveIdx,
    findFocusNonce,
    findMatchCase,
    setFindMatchCase,
    findWholeWord,
    setFindWholeWord,
    foundTurnId,
    findHits,
    findOperatorName,
    findNext,
    findPrev,
    selectFindHit,
    openFind,
    closeFind,
    onChatSectionKeyDown,
  };
}
