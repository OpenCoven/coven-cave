// Per-run stream event buffer: makes a live chat turn resumable after a
// transport drop (cave-h40l, plan C2). Recovery used to be post-hoc only — a
// dropped phone saw NOTHING until the turn ended and resync adopted the
// persisted reply. The send route now tees every StreamEvent through a
// bounded ring here; GET /api/chat/stream replays from a cursor and tails the
// live run, and a re-attach disarms the send route's detach-cap kill timer.
//
// Per-process state, matching the single-server posture of the chat stack
// (same exposure as chat-stop-registry and the PTY scrollback ring in
// server.ts).

import { chatRunOwnsKey, type ChatRunHandle } from "./chat-stop-registry.ts";
import type { RunBufferStatus } from "@/lib/chat-stream-health";
import type { StreamEvent } from "@/lib/stream-events";

export type BufferedStreamEvent = {
  /** 1-based, strictly increasing per run — the resume cursor. */
  seq: number;
  /** The event, JSON-serialized once at record time. */
  json: string;
};

export type RunStreamHooks = {
  /** A live tail attached (phone came back) — disarm the detach-cap kill. */
  attach: () => void;
  /** The last live tail detached — re-arm it (send route guards on its own
   *  original-request liveness before actually arming). */
  detach: () => void;
};

type InternalBufferedStreamEvent = BufferedStreamEvent & {
  bytes: number;
};

type RunBuffer = {
  keys: string[];
  events: InternalBufferedStreamEvent[];
  eventsHead: number;
  bytes: number;
  nextSeq: number;
  done: boolean;
  hooks: RunStreamHooks | null;
  liveTails: number;
  tailListeners: Set<(event: BufferedStreamEvent) => void>;
  finishListeners: Set<() => void>;
  reapTimer: NodeJS.Timeout | null;
};

// Mirrors the PTY scrollback discipline (server.ts SCROLLBACK_LIMIT_BYTES):
// enough for a long reply, bounded so a runaway turn can't grow the heap.
const RING_MAX_BYTES = 512 * 1024;
// A finished run lingers briefly so a phone that reconnects moments after the
// turn ended still drains the tail from the buffer; after this, resync from
// the persisted transcript is the (existing) recovery path.
const FINISHED_RETENTION_MS = 2 * 60_000;

const buffers = new Map<string, RunBuffer>();

// Cache the single most-recently serialized StreamEvent so chatSse() can reuse
// the JSON produced by runBuffer.record() without double JSON.stringify().
let lastRecordedEvent: { event: StreamEvent; json: string } | null = null;

/** Consume cached JSON for an event just recorded by `openRunBuffer().record()`. */
export function consumeRecordedEventJson(event: StreamEvent): string | null {
  if (lastRecordedEvent && lastRecordedEvent.event === event) {
    const json = lastRecordedEvent.json;
    lastRecordedEvent = null;
    return json;
  }
  return null;
}

export type RunBufferHandle = {
  /** Records the event and returns its seq — the SSE `id:` the original
   *  stream emits so any client holds a valid resume cursor. */
  record: (event: StreamEvent) => number;
  finish: () => void;
};

/**
 * Open a buffer for a starting run, reachable under every non-empty key
 * (runId, conversation id). Replaces any stale entry under the same keys —
 * a follow-up turn in the same conversation owns the key from then on. With
 * an admission owner, delayed setup cannot reclaim a successor's alias.
 */
export function openRunBuffer(
  keys: Array<string | null | undefined>,
  hooks: RunStreamHooks | null = null,
  owner?: ChatRunHandle,
): RunBufferHandle {
  const buffer: RunBuffer = {
    keys: [],
    events: [],
    eventsHead: 0,
    bytes: 0,
    nextSeq: 1,
    done: false,
    hooks,
    liveTails: 0,
    tailListeners: new Set(),
    finishListeners: new Set(),
    reapTimer: null,
  };
  for (const key of keys) {
    if (!key || (owner && !chatRunOwnsKey(owner, key))) continue;
    // A finished predecessor can still be reachable through another key
    // (normally its unique run id). Keep its reap timer armed: the callback
    // already checks map identity, so it will remove only predecessor
    // mappings and leave this replacement untouched.
    buffers.set(key, buffer);
    buffer.keys.push(key);
  }

  return {
    record: (event: StreamEvent) => {
      if (buffer.done) return buffer.nextSeq - 1;
      const json = JSON.stringify(event);
      lastRecordedEvent = { event, json };
      const bytes = Buffer.byteLength(json, "utf8");
      const entry: InternalBufferedStreamEvent = {
        seq: buffer.nextSeq++,
        json,
        bytes,
      };
      buffer.events.push(entry);
      buffer.bytes += bytes;
      while (buffer.bytes > RING_MAX_BYTES && buffer.events.length - buffer.eventsHead > 1) {
        const dropped = buffer.events[buffer.eventsHead];
        buffer.eventsHead += 1;
        buffer.bytes -= dropped.bytes;
      }
      if (buffer.eventsHead >= 256 && buffer.eventsHead * 2 >= buffer.events.length) {
        buffer.events = buffer.events.slice(buffer.eventsHead);
        buffer.eventsHead = 0;
      }
      for (const listener of buffer.tailListeners) listener(entry);
      return entry.seq;
    },
    finish: () => {
      if (buffer.done) return;
      buffer.done = true;
      buffer.liveTails = 0;
      for (const listener of buffer.finishListeners) listener();
      buffer.tailListeners.clear();
      buffer.finishListeners.clear();
      buffer.hooks = null;
      buffer.reapTimer = setTimeout(() => {
        for (const key of buffer.keys) {
          if (buffers.get(key) === buffer) buffers.delete(key);
        }
      }, FINISHED_RETENTION_MS);
      buffer.reapTimer.unref?.();
    },
  };
}

export type RunStreamSubscription = {
  /** Events with seq > cursor that are still retained, oldest first. */
  replay: BufferedStreamEvent[];
  /** Non-null when the cursor pre-dates the retained ring: events up to and
   *  including this seq were evicted — the client should full-resync after
   *  draining. */
  gapBeforeSeq: number | null;
  /** True when the run already finished — no live tail follows the replay. */
  done: boolean;
  unsubscribe: () => void;
};

/**
 * Replay a run's buffered events past `cursor` and, while it is still live,
 * tail new ones. Attaching disarms the send route's detach-cap kill via the
 * run's hooks; the last detach re-arms it. Returns null for unknown runs —
 * the caller falls back to post-hoc resync.
 */
export function subscribeRunStream(
  key: string,
  cursor: number,
  onEvent: (event: BufferedStreamEvent) => void,
  onFinish: () => void,
): RunStreamSubscription | null {
  const buffer = buffers.get(key);
  if (!buffer) return null;

  const oldestRetained = buffer.events[buffer.eventsHead]?.seq ?? buffer.nextSeq;
  const gapBeforeSeq = cursor + 1 < oldestRetained && buffer.nextSeq > 1 ? oldestRetained - 1 : null;
  const replay: BufferedStreamEvent[] = [];
  for (let i = buffer.eventsHead; i < buffer.events.length; i += 1) {
    const entry = buffer.events[i];
    if (entry.seq > cursor) replay.push({ seq: entry.seq, json: entry.json });
  }

  if (buffer.done) {
    return { replay, gapBeforeSeq, done: true, unsubscribe: () => {} };
  }

  buffer.tailListeners.add(onEvent);
  buffer.finishListeners.add(onFinish);
  buffer.liveTails += 1;
  if (buffer.liveTails === 1) buffer.hooks?.attach();

  let unsubscribed = false;
  return {
    replay,
    gapBeforeSeq,
    done: false,
    unsubscribe: () => {
      if (unsubscribed) return;
      unsubscribed = true;
      if (buffer.done) return;
      buffer.tailListeners.delete(onEvent);
      buffer.finishListeners.delete(onFinish);
      buffer.liveTails -= 1;
      if (buffer.liveTails === 0 && !buffer.done) buffer.hooks?.detach();
    },
  };
}

/** Test-only: drop all per-process state (and pending reap timers). */
export function resetRunBuffersForTest(): void {
  const seen = new Set<RunBuffer>();
  for (const buffer of buffers.values()) {
    if (seen.has(buffer)) continue;
    seen.add(buffer);
    if (buffer.reapTimer) clearTimeout(buffer.reapTimer);
  }
  buffers.clear();
}

/** Keep a reopened tab attached while it waits for canonical history. No replay
 * bytes are returned. A lost tab releases its tail on abort or at the deadline. */
export async function waitForChatRunSettlement(key: string, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  await new Promise<void>((resolve) => {
    const subscription = subscribeRunStream(key, Number.MAX_SAFE_INTEGER, () => {}, finish);
    const timer = setTimeout(finish, subscription && !subscription.done ? 20_000 : 750);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      subscription?.unsubscribe();
      resolve();
    }
    signal.addEventListener("abort", finish, { once: true });
    if (subscription?.done || signal.aborted) finish();
  });
}

/** Cheap existence probe (no hook side effects) — lets the resume route send
 *  a real 404 for unknown runs before committing to an SSE response. */
export function hasRunBuffer(key: string): boolean {
  return buffers.has(key);
}

/** Side-effect-free metadata probe for the debug/status route. */
export function getRunBufferStatus(key: string): RunBufferStatus | null {
  const buffer = buffers.get(key);
  if (!buffer) return null;
  const oldestRetainedSeq = buffer.events[buffer.eventsHead]?.seq ?? null;
  const latestSeq = buffer.nextSeq - 1;
  return {
    done: buffer.done,
    oldestRetainedSeq,
    latestSeq,
    retainedEventCount: buffer.events.length - buffer.eventsHead,
    retainedBytes: buffer.bytes,
    hasEvictedEvents: oldestRetainedSeq !== null && oldestRetainedSeq > 1,
    liveTails: buffer.liveTails,
  };
}
