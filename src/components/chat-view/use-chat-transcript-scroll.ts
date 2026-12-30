"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { extractChatRenderedText } from "@/lib/chat-rendered-text";
import type { TranscriptGroup } from "@/lib/chat-transcript-groups";
import type { Turn } from "@/lib/chat-turn-state";
import type { ChatHistoryState } from "@/lib/chat/history-load";
import {
  chatTranscriptWindow,
  chatTranscriptWindowForTurn,
  pageChatTranscriptWindow,
} from "@/lib/chat-transcript-window";
import {
  forgetReadingPlace,
  readReadingPlace,
  resolveReadingTurn,
  saveReadingPlace,
  type ReadingPlace,
} from "@/lib/chat-reading-place";
import { observeScrollRelease, useCoalescedScrollPin } from "@/lib/use-stick-to-bottom";

export interface UseChatTranscriptScrollParams {
  sessionId: string | null;
  turns: Turn[];
  activePath: Turn[];
  groupedTurns: readonly TranscriptGroup[];
  historyState: ChatHistoryState;
  scrollRef: RefObject<HTMLDivElement | null>;
  threadRef: RefObject<HTMLDivElement | null>;
  currentSessionRef: RefObject<string | null>;
  activePathRef: RefObject<Turn[]>;
  transcriptGroupCountRef: RefObject<number>;
  announce: (message: string, politeness?: "polite" | "assertive") => void;
}

export function useChatTranscriptScroll({
  sessionId,
  turns,
  activePath,
  groupedTurns,
  historyState,
  scrollRef,
  threadRef,
  currentSessionRef,
  activePathRef,
  transcriptGroupCountRef,
  announce,
}: UseChatTranscriptScrollParams) {
  // Follow-pin state (CHAT-D10-01): mirrored in a ref so the ResizeObserver,
  // scroll-release listener, and rAF coalesced pin (all effect-scoped) always
  // read the live value without re-subscribing.
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(true);
  const [newResponseContent, setNewResponseContent] = useState(false);
  const observedAssistantTurnIdRef = useRef<string | null>(null);
  const observedAssistantSourceRef = useRef("");
  // null follows the newest bounded window. Release freezes its start; paging
  // replaces that window rather than accumulating the thread in the DOM.
  const [transcriptWindowStart, setTranscriptWindowStart] = useState<number | null>(null);
  const transcriptWindowStartRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    transcriptWindowStartRef.current = transcriptWindowStart;
  });
  // The closed fold still shows just the recent exchange. Opening it starts
  // bounded browsing; it never lifts the mounting budget.
  const [foldOpen, setFoldOpen] = useState(false);
  const foldOpenRef = useRef(false);
  useLayoutEffect(() => {
    foldOpenRef.current = foldOpen;
  });
  // Distance-from-bottom captured at the instant of expansion so the prepended
  // older rows don't visually shove the viewport (restored in a layout effect).
  const expandAnchorRef = useRef<number | null>(null);
  const pageDirectionRef = useRef<-1 | 1 | null>(null);
  const releasedScrollAnchorRef = useRef<{ turnId: string | null; node: HTMLElement | null; top: number } | null>(null);
  // Where that anchor sat in the viewport and the branch, for leaving the chat (#6069).
  const readingAnchorRef = useRef<{ turnId: string; index: number; offset: number } | null>(null);
  const releasedAnchorFrameRef = useRef<number | null>(null);
  // The reading place being returned to after a chat switch (#6069). It is held
  // while late layout settles, until the person scrolls, presses or types.
  const [returningPlace, setReturningPlace] = useState<ReadingPlace | null>(null);
  const returningPlaceRef = useRef<{ place: ReadingPlace; turnId: string | null; framesLeft: number } | null>(null);

  const activeAssistantResponse = useMemo(() => {
    const turn = activePath.findLast((turn) => turn.role === "assistant");
    return {
      turnId: turn?.id ?? null,
      source: turn
        ? JSON.stringify(
            extractChatRenderedText(turn.text, { pending: Boolean(turn.pending) }),
          )
        : "",
    };
  }, [activePath]);
  const activeAssistantTurnId = activeAssistantResponse.turnId;
  const activeAssistantSource = activeAssistantResponse.source;

  useEffect(() => {
    // Until a returning reader's place is back, what loads is not news.
    if (returningPlaceRef.current && !returningPlaceRef.current.turnId) return;
    const turnChanged = observedAssistantTurnIdRef.current !== activeAssistantTurnId;
    const sourceChanged = observedAssistantSourceRef.current !== activeAssistantSource;
    observedAssistantTurnIdRef.current = activeAssistantTurnId;
    observedAssistantSourceRef.current = activeAssistantSource;

    if (following) {
      setNewResponseContent(false);
      return;
    }
    if (activeAssistantTurnId !== null && (turnChanged || sourceChanged)) {
      setNewResponseContent(true);
    }
  }, [activeAssistantSource, activeAssistantTurnId, following]);

  const holdReturningPlace = useCallback((): "missing" | "short" | "there" => {
    const scroller = scrollRef.current;
    const returning = returningPlaceRef.current;
    if (!scroller || !returning?.turnId) return "missing";
    const node = scroller.querySelector<HTMLElement>(`[data-turn-id="${CSS.escape(returning.turnId)}"]`);
    if (!node) return "missing";
    const drift = () => node.getBoundingClientRect().top - scroller.getBoundingClientRect().top - returning.place.offset;
    const before = drift();
    if (Math.abs(before) < 0.5) return "there";
    scroller.scrollTop += before;
    return Math.abs(drift()) < 1.5 ? "there" : "short";
  }, [scrollRef]);

  const captureReleasedScrollAnchor = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) {
      releasedScrollAnchorRef.current = null;
      return;
    }
    const viewport = scroller.getBoundingClientRect();
    let candidate: HTMLElement | null = null;
    for (const node of scroller.querySelectorAll<HTMLElement>("[data-turn-id]")) {
      const rect = node.getBoundingClientRect();
      if (rect.bottom > viewport.top + 1 && rect.top < viewport.bottom - 1) {
        candidate = node;
        break;
      }
    }
    releasedScrollAnchorRef.current = candidate
      ? { turnId: candidate.dataset.turnId ?? null, node: candidate, top: candidate.getBoundingClientRect().top }
      : null;
    const turnId = candidate?.dataset.turnId;
    readingAnchorRef.current = candidate && turnId
      ? {
          turnId,
          index: activePathRef.current.findIndex((turn) => turn.id === turnId),
          offset: candidate.getBoundingClientRect().top - viewport.top,
        }
      : null;
  }, [activePathRef, scrollRef]);

  const restoreReleasedScrollAnchor = useCallback(() => {
    if (followingRef.current) return;
    if (releasedAnchorFrameRef.current !== null) return;
    const restore = () => {
      releasedAnchorFrameRef.current = null;
      if (followingRef.current) return;
      const returning = returningPlaceRef.current;
      if (returning) {
        // A message mounts before its text, so the page can be too short to
        // reach the place. Its text can also land within one frame and match
        // the last chat's height, which reports no resize: look again.
        if (holdReturningPlace() === "short" && returning.framesLeft-- > 0) {
          releasedAnchorFrameRef.current = requestAnimationFrame(restore);
        }
        return;
      }
      const scroller = scrollRef.current;
      const anchor = releasedScrollAnchorRef.current;
      if (!scroller || !anchor) {
        captureReleasedScrollAnchor();
        return;
      }
      const anchoredNode =
        anchor.node?.isConnected
          ? anchor.node
          : Array.from(scroller.querySelectorAll<HTMLElement>("[data-turn-id]")).find(
              (node) => node.dataset.turnId === anchor.turnId,
            ) ?? null;
      if (!anchoredNode) {
        captureReleasedScrollAnchor();
        return;
      }
      const delta = anchoredNode.getBoundingClientRect().top - anchor.top;
      if (Math.abs(delta) >= 0.5) scroller.scrollTop += delta;
      captureReleasedScrollAnchor();
    };
    releasedAnchorFrameRef.current = requestAnimationFrame(restore);
  }, [captureReleasedScrollAnchor, holdReturningPlace, scrollRef]);

  const updateFollowing = useCallback((next: boolean) => {
    followingRef.current = next;
    setFollowing(next);
    returningPlaceRef.current = null;
    if (next) {
      setTranscriptWindowStart(null);
      setNewResponseContent(false);
      releasedScrollAnchorRef.current = null;
      if (releasedAnchorFrameRef.current !== null) {
        cancelAnimationFrame(releasedAnchorFrameRef.current);
        releasedAnchorFrameRef.current = null;
      }
    } else {
      setTranscriptWindowStart((start) => start ?? chatTranscriptWindow(transcriptGroupCountRef.current, null).start);
    }
    if (!next) {
      captureReleasedScrollAnchor();
    }
  }, [captureReleasedScrollAnchor, transcriptGroupCountRef]);

  // Restore before paint. Prefer a surviving overlapping turn; distance from
  // bottom handles fold changes, and an edge handles pages without an anchor.
  useLayoutEffect(() => {
    const anchor = expandAnchorRef.current;
    expandAnchorRef.current = null;
    const direction = pageDirectionRef.current;
    pageDirectionRef.current = null;
    if (anchor == null) return;
    const el = scrollRef.current;
    if (el) {
      const released = releasedScrollAnchorRef.current;
      const node = released?.turnId
        ? el.querySelector<HTMLElement>(`[data-turn-id="${CSS.escape(released.turnId)}"]`)
        : null;
      if (node && released) {
        el.scrollTop += node.getBoundingClientRect().top - released.top;
      } else if (direction !== null) {
        el.scrollTop = direction === -1 ? el.scrollHeight : 0;
      } else {
        el.scrollTop = Math.max(0, el.scrollHeight - anchor);
      }
      captureReleasedScrollAnchor();
    }
  }, [captureReleasedScrollAnchor, scrollRef, transcriptWindowStart, foldOpen]);

  // Release the follow-pin during browsing so a ResizeObserver cannot undo
  // the restored anchor. Stable callbacks preserve TranscriptRows' memo.
  const toggleFold = useCallback(() => {
    updateFollowing(false);
    const el = scrollRef.current;
    expandAnchorRef.current = el ? el.scrollHeight - el.scrollTop : null;
    captureReleasedScrollAnchor();
    setTranscriptWindowStart(chatTranscriptWindow(transcriptGroupCountRef.current, null).start);
    setFoldOpen(!foldOpenRef.current);
  }, [captureReleasedScrollAnchor, scrollRef, transcriptGroupCountRef, updateFollowing]);

  const pageTranscript = useCallback((direction: -1 | 1) => {
    const count = transcriptGroupCountRef.current;
    const current = chatTranscriptWindow(count, transcriptWindowStartRef.current);
    const next = pageChatTranscriptWindow(count, current.start, direction);
    if (next.start === current.start) return;
    updateFollowing(false);
    const el = scrollRef.current;
    expandAnchorRef.current = el ? el.scrollHeight - el.scrollTop : null;
    pageDirectionRef.current = direction;
    captureReleasedScrollAnchor();
    setTranscriptWindowStart(next.start);
    announce(direction === -1 ? "Showing earlier turns." : "Showing newer turns.");
  }, [announce, captureReleasedScrollAnchor, scrollRef, transcriptGroupCountRef, updateFollowing]);

  const schedulePin = useCoalescedScrollPin(scrollRef, followingRef);

  useEffect(() => {
    schedulePin();
  }, [turns, schedulePin]);

  // CHAT-D10-04: turns mutations are not the only thing that moves the tail.
  // MarkdownBlock (async mdToHtml), SyntaxBlock (async shiki swap), mermaid,
  // and images all change transcript height AFTER the final turns-driven pin
  // lands — without this observer the viewport is left sitting above the
  // bottom while `following` is still true ("the chat scrolled up by
  // itself"). While following, ANY size change of the thread (content
  // growth) or the scroller (composer/window resize) re-pins through the
  // same coalesced rAF. While released, late async layout above the viewport
  // preserves the first visible turn's screen position, which stands in for
  // native scroll anchoring in WKWebView.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (followingRef.current) {
        schedulePin();
        return;
      }
      restoreReleasedScrollAnchor();
    });
    ro.observe(scroller);
    const thread = threadRef.current;
    if (thread) ro.observe(thread);
    return () => ro.disconnect();
  }, [restoreReleasedScrollAnchor, schedulePin, scrollRef, threadRef]);

  useEffect(() => () => {
    if (releasedAnchorFrameRef.current !== null) {
      cancelAnimationFrame(releasedAnchorFrameRef.current);
      releasedAnchorFrameRef.current = null;
    }
  }, []);

  // A freshly opened chat (or session switch) follows by default; the pin
  // effect above then handles the initial scroll-to-bottom once history lands.
  // Reset the page and fold too; switching never remounts ChatView or its stream.
  useEffect(() => {
    updateFollowing(true);
    // The fold is per-thread: arriving in a new chat should land on its recent
    // exchange, not inherit the last thread's expansion.
    setFoldOpen(false);
    expandAnchorRef.current = null;
    pageDirectionRef.current = null;
    releasedScrollAnchorRef.current = null;
  }, [sessionId, updateFollowing]);

  // Unless the person was reading further up when they left this chat (#6069).
  useEffect(() => {
    const place = readReadingPlace(sessionId);
    setReturningPlace(place);
    if (place) {
      followingRef.current = false;
      setFollowing(false);
      setFoldOpen(place.foldOpen);
      returningPlaceRef.current = { place, turnId: null, framesLeft: 120 };
    }
  }, [sessionId]);

  // Leaving a chat saves the place, or clears it when following the newest
  // message. A chat left before its place was back keeps the one it had. The
  // anchor was measured while the old transcript was still on screen.
  useEffect(() => {
    if (!sessionId) return;
    return () => {
      const returning = returningPlaceRef.current;
      if (returning && !returning.turnId) return;
      const anchor = readingAnchorRef.current;
      if (followingRef.current) forgetReadingPlace(sessionId);
      else if (!returning && anchor) {
        saveReadingPlace(sessionId, {
          ...anchor,
          foldOpen: foldOpenRef.current,
          seenTurnId: observedAssistantTurnIdRef.current,
          seenLength: observedAssistantSourceRef.current.length,
        });
      }
    };
  }, [sessionId]);

  // Return to the saved place as soon as its message is loaded, before paint.
  useLayoutEffect(() => {
    const returning = returningPlaceRef.current;
    if (!returning || returning.place !== returningPlace || returning.turnId || currentSessionRef.current !== sessionId) return;
    const failed = historyState === "missing" || historyState === "denied" || historyState === "error";
    const loaded = (historyState === "loaded" || historyState === "offline") && activePath.length > 0;
    const turnId = resolveReadingTurn(returning.place, activePath, failed || loaded);
    if (turnId === undefined) return;
    const target = turnId ? chatTranscriptWindowForTurn(groupedTurns, turnId, transcriptWindowStart) : null;
    if (!turnId || !target) {
      updateFollowing(true);
      schedulePin();
      return;
    }
    if (target.start !== transcriptWindowStart) {
      setTranscriptWindowStart(target.start);
      return;
    }
    returning.turnId = turnId;
    if (holdReturningPlace() === "missing") {
      updateFollowing(true);
      schedulePin();
      return;
    }
    restoreReleasedScrollAnchor();
    observedAssistantTurnIdRef.current = returning.place.seenTurnId;
    observedAssistantSourceRef.current =
      activeAssistantSource.length === returning.place.seenLength ? activeAssistantSource : "";
  }, [activeAssistantSource, activePath, currentSessionRef, groupedTurns, historyState, holdReturningPlace, restoreReleasedScrollAnchor, returningPlace, schedulePin, sessionId, transcriptWindowStart, updateFollowing]);

  // The person takes over with any input; the ordinary anchor holds from there.
  useEffect(() => {
    const takeOver = () => {
      if (!returningPlaceRef.current?.turnId) return;
      returningPlaceRef.current = null;
      captureReleasedScrollAnchor();
    };
    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const input of inputs) window.addEventListener(input, takeOver, { capture: true, passive: true });
    return () => { for (const input of inputs) window.removeEventListener(input, takeOver, { capture: true }); };
  }, [captureReleasedScrollAnchor]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) return observeScrollRelease(el, followingRef, () => updateFollowing(false));
  }, [scrollRef, updateFollowing]);

  // Re-pin: only when the user actually returns to the true bottom (small
  // epsilon). While following this is a no-op, so the pin's own scroll events
  // can never count as user intent.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      if (followingRef.current) return;
      if (returningPlaceRef.current) return;
      captureReleasedScrollAnchor();
      const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
      const mountedWindow = chatTranscriptWindow(
        transcriptGroupCountRef.current,
        transcriptWindowStartRef.current,
      );
      if (gap <= 4 && mountedWindow.end === transcriptGroupCountRef.current) updateFollowing(true);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [captureReleasedScrollAnchor, scrollRef, transcriptGroupCountRef, updateFollowing]);

  return {
    following,
    followingRef,
    newResponseContent,
    setNewResponseContent,
    observedAssistantTurnIdRef,
    observedAssistantSourceRef,
    transcriptWindowStart,
    setTranscriptWindowStart,
    transcriptWindowStartRef,
    foldOpen,
    setFoldOpen,
    expandAnchorRef,
    pageDirectionRef,
    returningPlaceRef,
    captureReleasedScrollAnchor,
    updateFollowing,
    toggleFold,
    pageTranscript,
    schedulePin,
  };
}
