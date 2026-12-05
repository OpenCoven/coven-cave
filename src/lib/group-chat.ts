import type { ToolStatus } from "./chat-tool-state.ts";
/**
 * group-chat.ts — pure model + reducers for the Group Chat ("coven") surface.
 *
 * A *coven* is a saved set of familiars you talk to together. Each Coven chooses
 * whether a prompt fans out to everyone in parallel (broadcast) or moves through
 * the selected speaking order with peer-reply relay (round robin). Both modes use
 * one `/api/chat/send` stream and resumable session per familiar because the
 * daemon/Coven CLI has no server-side "group session" concept.
 *
 * Everything here is framework-free and deterministic (except the thin
 * localStorage + id/time wrappers at the bottom) so the streaming reducers and
 * group bookkeeping are unit-testable without a DOM.
 */

const GROUPS_KEY = "cave:group-chat:groups:v1";
const TRANSCRIPTS_KEY_PREFIX = "cave:group-chat:transcript:";
/** Max turns kept in a persisted transcript. The roundtable prompt already
 *  windows history far tighter than this, so capping the stored tail loses
 *  nothing the model sees — it only bounds localStorage growth (and the cost
 *  of re-serializing the transcript on save). */
export const TRANSCRIPT_CAP = 200;
/** A human-originated Coven turn may trigger a small, bounded delegation tree.
 *  Two hops supports A → B → C while preventing an open-ended agent loop. */
export const MAX_COVEN_DELEGATION_DEPTH = 2;
/** Independent cap for wide fan-out within one human turn. */
export const MAX_COVEN_DELEGATIONS_PER_TURN = 4;

export const COVEN_RESPONSE_MODES = ["broadcast", "round-robin"] as const;
export type CovenResponseMode = (typeof COVEN_RESPONSE_MODES)[number];

/** A saved group of familiars chatted with together. */
export type CovenGroup = {
  id: string;
  name: string;
  familiarIds: string[];
  /** Undefined asks all included members. Null awaits the room’s first member. */
  firstResponderId?: string | null;
  /**
   * Members sitting out the next run. They keep membership, order and pinned
   * session; they just do not receive the next message. Absent means everyone
   * is in, which is what every coven saved before this field existed.
   */
  excludedFamiliarIds?: string[];
  /** Per-familiar resumed session ids so each thread survives reloads. */
  sessions: Record<string, string>;
  /** Registered project every participant can access. Required before launch. */
  projectId?: string;
  /** How a multi-recipient human turn is dispatched. */
  responseMode: CovenResponseMode;
  /** Optional one-line "what is this coven about?" (details drawer). */
  subject?: string;
  /** Optional short running summary of the conversation (details drawer). */
  summary?: string;
  /**
   * Shared conversation topic, always visible in the group header and relayed
   * to every participant so the whole coven knows what is being discussed.
   */
  topic?: string;
  /**
   * Shared conversation goal — what the group is trying to achieve together.
   * Always visible in the group header and relayed to every participant.
   */
  goal?: string;
  createdAt: string;
  updatedAt: string;
};

/** One prompt the user broadcast to the whole coven. */
export type GroupUserTurn = {
  id: string;
  role: "user";
  text: string;
  /**
   * Familiar ids this prompt was directed at via `@mentions`. When present the
   * message was *targeted* — only these participants replied. Absent/undefined
   * means it was broadcast to the whole coven.
   */
  targetFamiliarIds?: string[];
  /** Present when this prompt was emitted by another familiar rather than the
   *  human composer. These fields make the handoff attributable and idempotent
   *  across transcript persistence and React re-renders. */
  delegatedByFamiliarId?: string;
  delegationSourceReplyId?: string;
  delegationDepth?: number;
  /** Snapshot at send time so retries keep the original turn semantics. */
  responseMode?: CovenResponseMode;
  createdAt: string;
};

export type GroupReplyStatus = "queued" | "streaming" | "done" | "error";

/** One familiar's reply to a user turn. There is exactly one per participant. */
export type GroupReply = {
  id: string;
  role: "assistant";
  familiarId: string;
  /** Id of the {@link GroupUserTurn} this answers. */
  replyTo: string;
  /** Identifier sent to the chat transport for this dispatch attempt. */
  runId?: string;
  stopRequested?: boolean;
  /** Resolved once the stream emits its `session` event. */
  sessionId: string | null;
  text: string;
  status: GroupReplyStatus;
  /** Latest progress/tool label — the "thinking…" line while streaming. */
  activity?: string;
  /**
   * What produced {@link activity}. `status: "streaming"` with no text yet is
   * three different things to a reader — thinking, running a tool, or relaying
   * progress — and the run header has to name which. The stream already
   * distinguishes them (`tool_use` vs `progress`); this keeps that distinction
   * instead of flattening both into one label.
   */
  activityKind?: "progress" | "tool";
  /** Observed tool calls, including requests whose execution is unconfirmed. */
  toolCalls?: string[];
  /** Stable wire IDs deduplicate request/start/result frames of the same call. */
  toolCallIds?: string[];
  /**
   * How a non-completing turn ended, when the operator ended it rather than the
   * model failing. `stopped` kept whatever had streamed; `skipped` never
   * started. Both are `status: "error"` on the wire — the distinction is the
   * difference between "something broke" and "you ended it", and the run
   * summary must not report the second as the first.
   */
  outcome?: "stopped" | "skipped" | "unknown";
  error?: string;
  durationMs?: number;
  costUsd?: number;
  createdAt: string;
};

export type GroupTurn = GroupUserTurn | GroupReply;

/**
 * The subset of `/api/chat/send` stream events the group surface consumes.
 * Mirrors the shape in chat-view.tsx; unknown kinds are ignored by the reducer.
 */
export type GroupStreamEvent =
  | { kind: "session"; sessionId: string }
  | { kind: "user"; text: string }
  | { kind: "assistant_chunk"; text: string }
  | { kind: "assistant_replace"; text: string }
  | { kind: "progress"; label?: string; status?: "running" | "done" | "notice" | "error" }
  | { kind: "tool_use"; id?: string; name?: string; status?: ToolStatus }
  | { kind: "done"; cancelled?: boolean; durationMs?: number; isError?: boolean; sessionId?: string; costUsd?: number }
  | { kind: "error"; message: string; code?: string };

// ---------------------------------------------------------------------------
// Streaming reducers (pure)
// ---------------------------------------------------------------------------

/** Replace rendered text without changing terminal status, errors, or activity. */
export function replaceGroupReplyText(reply: GroupReply, text: string): GroupReply {
  return { ...reply, text };
}

/** EOF alone cannot establish whether the familiar finished its work. */
export function closeGroupReplyStream(reply: GroupReply): GroupReply {
  if (reply.status !== "queued" && reply.status !== "streaming") return reply;
  return {
    ...reply,
    status: "error",
    outcome: "unknown",
    activity: undefined,
    activityKind: undefined,
    error: "The connection closed before the familiar confirmed the outcome.",
  };
}

/** Apply one stream event to a reply, returning the next immutable state. */
export function applyGroupEvent(reply: GroupReply, ev: GroupStreamEvent): GroupReply {
  switch (ev.kind) {
    case "session":
      return { ...reply, sessionId: ev.sessionId };
    case "assistant_chunk":
      return {
        ...reply,
        status: "streaming",
        activity: undefined,
        activityKind: undefined,
        text: reply.text + ev.text,
      };
    case "assistant_replace":
      return {
        ...reply,
        status: "streaming",
        activity: undefined,
        activityKind: undefined,
        text: ev.text,
      };
    case "progress":
      return {
        ...reply,
        status: reply.status === "queued" ? "streaming" : reply.status,
        activity: ev.status === "done" ? reply.activity : ev.label ?? reply.activity,
        activityKind: ev.status === "done" ? reply.activityKind : "progress",
      };
    case "tool_use":
      return {
        ...reply,
        status: reply.status === "queued" ? "streaming" : reply.status,
        activity: ev.name
          ? ev.status === "requested" ? `${ev.name} · Requested`
            : ev.status === "unknown" ? `${ev.name} · Outcome unknown` : ev.status === "rejected" ? `${ev.name} · Rejected` : `${ev.name}…`
          : reply.activity,
        activityKind: "tool",
        // Current events always have IDs. Keep the legacy start-only fallback
        // for older producers that cannot correlate requests and results.
        toolCalls:
          ev.name && (ev.id ? !reply.toolCallIds?.includes(ev.id) : ev.status === undefined || ev.status === "requested" || ev.status === "running")
            ? [...(reply.toolCalls ?? []), ev.name]
            : reply.toolCalls,
        toolCallIds: ev.id && ev.name && !reply.toolCallIds?.includes(ev.id)
          ? [...(reply.toolCallIds ?? []), ev.id]
          : reply.toolCallIds,
      };
    case "done":
      return {
        ...reply,
        status: ev.cancelled || ev.isError ? "error" : "done",
        outcome: ev.cancelled ? "stopped" : undefined,
        sessionId: ev.sessionId ?? reply.sessionId,
        durationMs: ev.durationMs ?? reply.durationMs,
        costUsd: ev.costUsd ?? reply.costUsd,
        activity: undefined,
        activityKind: undefined,
        error: ev.isError ? reply.error ?? "request failed" : reply.error,
      };
    case "error":
      return {
        ...reply,
        status: "error",
        error: ev.message,
        activity: undefined,
        activityKind: undefined,
      };
    default:
      return reply;
  }
}

/**
 * Parse the rolling SSE buffer into complete `data:` events, returning the
 * leftover partial frame. Same `\n\n`-delimited framing as chat-view.tsx.
 * Frames may carry `id:` lines ahead of the `data:` payload (/api/chat/send
 * frames every event as "id: N\ndata: {json}" for stream resume) — requiring
 * the frame to *start with* "data:" dropped every id-carrying event (cave-am2b).
 */
export function parseSseBuffer(buffer: string): { events: GroupStreamEvent[]; rest: string } {
  const events: GroupStreamEvent[] = [];
  let rest = buffer;
  let idx: number;
  while ((idx = rest.indexOf("\n\n")) >= 0) {
    const frame = rest.slice(0, idx);
    rest = rest.slice(idx + 2);
    const data: string[] = [];
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    }
    const payload = data.join("\n").trim();
    if (!payload) continue;
    try {
      events.push(JSON.parse(payload) as GroupStreamEvent);
    } catch {
      /* skip malformed frame */
    }
  }
  return { events, rest };
}

// ---------------------------------------------------------------------------
// Group bookkeeping (pure)
// ---------------------------------------------------------------------------

/** Derive a friendly default name from participant display names. */
export function defaultGroupName(names: string[]): string {
  const clean = names.map((n) => n.trim()).filter(Boolean);
  if (clean.length === 0) return "New coven";
  if (clean.length === 1) return clean[0];
  if (clean.length === 2) return `${clean[0]} & ${clean[1]}`;
  return `${clean[0]}, ${clean[1]} +${clean.length - 2}`;
}

// ---------------------------------------------------------------------------
// @mentions — tag specific familiars to target a message at them (pure)
// ---------------------------------------------------------------------------

/** A coven member as seen by the mention parser/autocomplete. */
export type MentionableFamiliar = { id: string; name: string };

export type CovenDelegation = {
  targetFamiliarId: string;
  task: string;
};

export type ExtractedCovenDelegations = {
  visible: string;
  delegations: CovenDelegation[];
};

const DELEGATION_OPEN = "<coven:delegation";
const COMPLETE_DELEGATION_RE =
  /<coven:delegation\s+target="([a-z0-9][a-z0-9_-]*)">([\s\S]*?)<\/coven:delegation>/gi;

/** Ranges where marker-shaped text is documentation, not an instruction. */
function delegationIgnoredRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const re of [
    /```[\s\S]*?(?:```|$)/g,
    /~~~[\s\S]*?(?:~~~|$)/g,
    /(`+)[^\n]*?\1/g,
    /^[ \t]{0,3}>.*$/gm,
    /^(?: {4,}|\t).*$/gm,
  ]) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(text))) ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

/**
 * Extract explicit familiar-issued delegation controls while returning the
 * human-readable reply without their hidden trailer. A plain `@Name` is never
 * enough to dispatch work: only a complete, non-quoted control marker routes.
 * The incomplete trailing marker is hidden during streaming so control markup
 * does not flicker into the reply bubble.
 */
export function extractCovenDelegations(text: string): ExtractedCovenDelegations {
  const ignored = delegationIgnoredRanges(text);
  const isIgnored = (index: number) => ignored.some(([start, end]) => index >= start && index < end);
  const delegations: CovenDelegation[] = [];
  const remove: Array<[number, number]> = [];
  const seenTargets = new Set<string>();
  let match: RegExpExecArray | null;
  COMPLETE_DELEGATION_RE.lastIndex = 0;
  while ((match = COMPLETE_DELEGATION_RE.exec(text))) {
    if (isIgnored(match.index)) continue;
    remove.push([match.index, match.index + match[0].length]);
    // Familiar ids are validated case-insensitively but remain case-sensitive
    // identifiers on Linux filesystems and throughout the roster. Preserve the
    // exact roster id emitted in the control instead of silently changing it.
    const targetFamiliarId = match[1];
    const task = match[2].trim();
    if (!task || seenTargets.has(targetFamiliarId)) continue;
    seenTargets.add(targetFamiliarId);
    delegations.push({ targetFamiliarId, task });
  }

  let visible = text;
  for (const [start, end] of remove.sort((a, b) => b[0] - a[0])) {
    visible = visible.slice(0, start) + visible.slice(end);
  }
  const partial = visible.lastIndexOf(DELEGATION_OPEN);
  if (partial >= 0 && !delegationIgnoredRanges(visible).some(([start, end]) => partial >= start && partial < end)) {
    visible = visible.slice(0, partial);
  }
  return { visible: visible.trimEnd(), delegations };
}

function normalizeDelegationTaskText(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function delegationInstructionSegments(text: string): string[] {
  const ignored = delegationIgnoredRanges(text).sort(([startA], [startB]) => startA - startB);
  const segments: string[] = [];
  let cursor = 0;
  for (const [start, end] of ignored) {
    if (end <= cursor) continue;
    if (start > cursor) segments.push(text.slice(cursor, start));
    cursor = end;
  }
  if (cursor < text.length) segments.push(text.slice(cursor));
  return segments;
}

/**
 * Delegation controls are model output, so the hidden routed task must be a
 * verbatim visible task, modulo whitespace. This keeps the visible @mention as
 * the operator-auditable source of truth and prevents a hidden trailer from
 * smuggling a different instruction.
 */
export function isCovenDelegationTaskVisible(visible: string, delegation: CovenDelegation): boolean {
  const task = normalizeDelegationTaskText(delegation.task);
  return (
    task.length > 0 &&
    delegationInstructionSegments(visible).some((segment) =>
      normalizeDelegationTaskText(segment).includes(task),
    )
  );
}

/** True for a char that may not abut the end of a matched `@name` (a word char,
 *  so `@Alpha` does not greedily match a participant named `Al`). */
function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[a-z0-9_]/i.test(ch);
}

/** True if char `before` permits an `@` to *start* a mention (start-of-string
 *  or whitespace — so an email like `a@b` is never read as a mention). */
function isMentionBoundary(before: string): boolean {
  return before === "" || /\s/.test(before);
}

/**
 * Scan free text for `@mentions` of the given participants and return the ids
 * of every familiar named (deduped, in first-seen order). Matching is
 * case-insensitive and prefers the longest participant name, so `@Alpha Star`
 * resolves to "Alpha Star" rather than a shorter "Alpha". Only ids present in
 * `participants` are ever returned. Empty result ⇒ no valid mention ⇒ caller
 * should broadcast to the whole coven.
 */
export function parseMentions(text: string, participants: MentionableFamiliar[]): string[] {
  return matchingMentionRecipients(text, participants).map(member => member.id);
}

function matchingMentionRecipients(text: string, participants: MentionableFamiliar[]): MentionableFamiliar[] {
  const byLongest = [...participants]
    .filter((p) => p.name.trim())
    .sort((a, b) => b.name.length - a.name.length);
  if (byLongest.length === 0) return [];
  const lower = text.toLowerCase();
  const matched = new Map<string, MentionableFamiliar>();
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "@") continue;
    if (!isMentionBoundary(i === 0 ? "" : text[i - 1])) continue;
    const rest = lower.slice(i + 1);
    for (const p of byLongest) {
      const name = p.name.toLowerCase();
      if (!rest.startsWith(name)) continue;
      if (isWordChar(rest[name.length])) continue; // `@Alpine` ≠ `@Alpha`
      if (!matched.has(p.id)) matched.set(p.id, p);
      break;
    }
  }
  return [...matched.values()];
}

/** Keep the identity of an addressed familiar while their mention remains in a draft. */
export function draftMentionRecipients(
  text: string,
  roster: MentionableFamiliar[],
  previous: MentionableFamiliar[],
): MentionableFamiliar[] {
  return matchingMentionRecipients(text, [...previous, ...roster]);
}

/**
 * Resolve the authoritative recipients for one coven message.
 *
 * Composer messages derive their targets from visible `@mentions`, falling
 * back to the full coven when none are present. One-tap UI actions such as a
 * familiar's next-path suggestion may instead provide explicit ids. In that
 * case visible mentions are deliberately ignored so generated suggestion text
 * cannot widen the destination set.
 */
export function resolveGroupMessageTargets(
  text: string,
  groupFamiliarIds: string[],
  participants: MentionableFamiliar[],
  explicitTargetFamiliarIds?: string[],
  /**
   * Who an *untargeted* message fans out to — the roster minus anyone sitting
   * the next run out. Defaults to the whole coven.
   *
   * Deliberately not applied to the targeted branch: addressing a familiar by
   * name is the explicit override of their sit-out, and silently dropping an
   * @mention would be the surface disagreeing with what the user typed.
   */
  includedFamiliarIds?: string[],
): { targetIds: string[]; targeted: boolean } {
  const mentioned = explicitTargetFamiliarIds === undefined ? parseMentions(text, participants) : [];
  const requested = explicitTargetFamiliarIds ?? mentioned;
  const targeted = explicitTargetFamiliarIds !== undefined || mentioned.length > 0;
  const included = includedFamiliarIds ?? groupFamiliarIds;
  return {
    targetIds: targeted
      ? groupFamiliarIds.filter((id) => requested.includes(id))
      : groupFamiliarIds.filter((id) => included.includes(id)),
    targeted,
  };
}

/** Prefix a suggestion with the author mention shown in the user transcript. */
export function mentionSuggestionAuthor(suggestion: string, displayName: string): string {
  return `@${displayName.trim()} ${suggestion.trim()}`.trim();
}

/** A picker-confirmed mention token in the current composer draft. */
export type MentionCompletion = {
  start: number;
  end: number;
  name: string;
};

function isMentionCompletionValid(
  text: string,
  completion: MentionCompletion,
): boolean {
  const name = completion.name.trim();
  return (
    name.length > 0 &&
    completion.start >= 0 &&
    completion.end === completion.start + name.length + 1 &&
    text.slice(completion.start, completion.end) === `@${name}` &&
    isMentionBoundary(completion.start === 0 ? "" : text[completion.start - 1]) &&
    !isWordChar(text[completion.end])
  );
}

/**
 * Carry picker-confirmed mention spans across one textarea edit. Spans after
 * the edit shift with the text; a span is discarded only when the edit touches
 * its token or makes that token cease to be a valid standalone mention.
 */
export function reconcileMentionCompletions(
  previousText: string,
  nextText: string,
  completions: readonly MentionCompletion[],
): MentionCompletion[] {
  let changeStart = 0;
  const sharedLength = Math.min(previousText.length, nextText.length);
  while (
    changeStart < sharedLength &&
    previousText[changeStart] === nextText[changeStart]
  ) {
    changeStart++;
  }

  let previousEnd = previousText.length;
  let nextEnd = nextText.length;
  while (
    previousEnd > changeStart &&
    nextEnd > changeStart &&
    previousText[previousEnd - 1] === nextText[nextEnd - 1]
  ) {
    previousEnd--;
    nextEnd--;
  }

  const delta = nextText.length - previousText.length;
  const reconciled: MentionCompletion[] = [];
  for (const completion of completions) {
    let nextCompletion = completion;
    if (previousEnd <= completion.start) {
      nextCompletion = {
        ...completion,
        start: completion.start + delta,
        end: completion.end + delta,
      };
    } else if (changeStart < completion.end) {
      continue;
    }
    if (isMentionCompletionValid(nextText, nextCompletion)) {
      reconciled.push(nextCompletion);
    }
  }
  return reconciled;
}

/**
 * Locate the `@mention` token the caret is currently editing, for autocomplete.
 * Returns the `@`'s index and the partial query typed after it, or `null` when
 * the caret is not inside a mention. The token starts at an `@` preceded by
 * whitespace/start and does not span an `@` or newline. Picker-confirmed token
 * spans stay complete while ordinary prose around them changes.
 */
export function findActiveMention(
  text: string,
  caret: number,
  completions: readonly MentionCompletion[] = [],
): { start: number; query: string } | null {
  let i = caret - 1;
  while (i >= 0 && text[i] !== "@" && text[i] !== "\n") i--;
  if (i < 0 || text[i] !== "@") return null;
  if (!isMentionBoundary(i === 0 ? "" : text[i - 1])) return null;
  if (
    completions.some(
      (completion) =>
        completion.start === i &&
        isMentionCompletionValid(text, completion),
    )
  ) {
    return null;
  }
  return { start: i, query: text.slice(i + 1, caret) };
}

/**
 * Filter participants matching an in-progress mention query (case-insensitive
 * prefix on the display name). A blank query lists everyone.
 */
export function matchMentions(
  query: string,
  participants: MentionableFamiliar[],
): MentionableFamiliar[] {
  const q = query.trim().toLowerCase();
  if (!q) return participants;
  return participants.filter((p) => p.name.toLowerCase().startsWith(q));
}

/**
 * Replace the active mention token (`@<query>` at `start`) with the chosen
 * familiar's full `@name `, returning the new text and caret position.
 */
export function applyMention(
  text: string,
  start: number,
  query: string,
  name: string,
): { text: string; caret: number; completion: MentionCompletion } {
  const completedName = name.trim();
  const insert = `@${completedName} `;
  const end = start + 1 + query.length;
  return {
    text: text.slice(0, start) + insert + text.slice(end),
    caret: start + insert.length,
    completion: {
      start,
      end: start + completedName.length + 1,
      name: completedName,
    },
  };
}

export function makeGroup(
  name: string,
  familiarIds: string[],
  now: string,
  id: string,
): CovenGroup {
  return {
    id,
    name: name.trim() || "New coven",
    familiarIds: dedupe(familiarIds),
    firstResponderId: familiarIds[0] ?? null,
    sessions: {},
    responseMode: "broadcast",
    createdAt: now,
    updatedAt: now,
  };
}

/** Insert or replace a group, keeping most-recently-updated first. */
export function upsertGroup(groups: CovenGroup[], group: CovenGroup): CovenGroup[] {
  const rest = groups.filter((g) => g.id !== group.id);
  return [group, ...rest].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function removeGroup(groups: CovenGroup[], id: string): CovenGroup[] {
  return groups.filter((g) => g.id !== id);
}

/** Record (or clear) the resumed session id for one familiar in a group. */
export function setGroupSession(
  group: CovenGroup,
  familiarId: string,
  sessionId: string | null,
  now: string,
): CovenGroup {
  const sessions = { ...group.sessions };
  if (sessionId) sessions[familiarId] = sessionId;
  else delete sessions[familiarId];
  return { ...group, sessions, updatedAt: now };
}

/**
 * Change the group's project context. Existing harness session ids are
 * cwd-scoped, so a project change must start fresh participant sessions rather
 * than resuming those tokens in a different root.
 */
export function setGroupProject(
  group: CovenGroup,
  projectId: string | null,
  now: string,
): CovenGroup {
  const nextProjectId = projectId?.trim() || undefined;
  if (nextProjectId === group.projectId) return group;
  return {
    ...group,
    projectId: nextProjectId,
    sessions: {},
    updatedAt: now,
  };
}

/** Update a group's participant roster, dropping orphaned session pins. */
export function setGroupParticipants(
  group: CovenGroup,
  familiarIds: string[],
  now: string,
): CovenGroup {
  const ids = dedupe(familiarIds);
  const sessions: Record<string, string> = {};
  for (const id of ids) {
    if (group.sessions[id]) sessions[id] = group.sessions[id];
  }
  // A familiar removed from the coven cannot stay on the sit-out list: it would
  // silently sit the familiar out again if it were ever re-added.
  const excludedFamiliarIds = (group.excludedFamiliarIds ?? []).filter((id) => ids.includes(id));
  return {
    ...group,
    familiarIds: ids,
    firstResponderId: group.firstResponderId === null ? ids[0] ?? null : group.firstResponderId,
    sessions,
    ...(excludedFamiliarIds.length > 0 ? { excludedFamiliarIds } : { excludedFamiliarIds: undefined }),
    updatedAt: now,
  };
}

/**
 * The familiars that take part in the next run, in the selected order.
 *
 * Sitting a familiar out is not removing it: it keeps its membership, its
 * pinned session and its place in the order, and simply does not receive the
 * next message.
 */
export function includedGroupParticipants(group: CovenGroup): string[] {
  const excluded = new Set(group.excludedFamiliarIds ?? []);
  return group.familiarIds.filter((id) => !excluded.has(id));
}

/** The default audience is narrowed by attendance and the room’s responder choice. */
export function defaultGroupRecipients(group: CovenGroup): string[] {
  const included = includedGroupParticipants(group);
  return group.firstResponderId === undefined
    ? included
    : included.filter(id => id === group.firstResponderId);
}

/** Toggle one familiar's "in the next run" switch. */
export function setGroupParticipantIncluded(
  group: CovenGroup,
  familiarId: string,
  included: boolean,
  now: string,
): CovenGroup {
  if (!group.familiarIds.includes(familiarId)) return group;
  const excluded = new Set(group.excludedFamiliarIds ?? []);
  if (included === !excluded.has(familiarId)) return group;
  if (included) excluded.delete(familiarId);
  else excluded.add(familiarId);
  const next = group.familiarIds.filter((id) => excluded.has(id));
  return {
    ...group,
    excludedFamiliarIds: next.length > 0 ? next : undefined,
    updatedAt: now,
  };
}

/**
 * Move one familiar earlier (-1) or later (+1) in the selected order.
 *
 * Returns the SAME object at either end of the list, so a no-op arrow press
 * does not bump `updatedAt` and reshuffle the rail.
 */
export function moveGroupParticipant(
  group: CovenGroup,
  familiarId: string,
  delta: -1 | 1,
  now: string,
): CovenGroup {
  const index = group.familiarIds.indexOf(familiarId);
  const target = index + delta;
  if (index === -1 || target < 0 || target >= group.familiarIds.length) return group;
  const familiarIds = [...group.familiarIds];
  [familiarIds[index], familiarIds[target]] = [familiarIds[target], familiarIds[index]];
  return { ...group, familiarIds, updatedAt: now };
}

export function setGroupResponseMode(
  group: CovenGroup,
  responseMode: CovenResponseMode,
  now: string,
): CovenGroup {
  return {
    ...group,
    responseMode,
    updatedAt: now,
  };
}

/**
 * Update the optional details-drawer fields (subject / running summary).
 * Returns the SAME object when nothing changed so callers can skip a persist
 * (and the updatedAt-driven rail reorder) on a no-op blur commit.
 */
export function setGroupDetails(
  group: CovenGroup,
  details: { subject?: string; summary?: string },
  now: string,
): CovenGroup {
  const subject = details.subject !== undefined ? details.subject : group.subject;
  const summary = details.summary !== undefined ? details.summary : group.summary;
  if (subject === group.subject && summary === group.summary) return group;
  return { ...group, subject, summary, updatedAt: now };
}

/**
 * Update the shared conversation topic and goal shown in the group header.
 * Returns the SAME object when nothing changed so callers can skip a persist
 * (and the updatedAt-driven rail reorder) on a no-op blur commit.
 */
export function setGroupTopicGoal(
  group: CovenGroup,
  patch: { topic?: string; goal?: string },
  now: string,
): CovenGroup {
  const topic = patch.topic !== undefined ? patch.topic : group.topic;
  const goal = patch.goal !== undefined ? patch.goal : group.goal;
  if (topic === group.topic && goal === group.goal) return group;
  return { ...group, topic, goal, updatedAt: now };
}

/** Filter recipients without changing the user-selected Coven order. */
export function orderRoundRobinFamiliarIds(
  familiarIds: string[],
  targetIds: string[],
): string[] {
  const roster = dedupe(familiarIds);
  const targets = new Set(dedupe(targetIds));
  if (roster.length === 0 || targets.size === 0) return [];
  return roster.filter((id) => targets.has(id));
}

function dedupe(ids: string[]): string[] {
  return [...new Set(ids.filter(Boolean))];
}

// ---------------------------------------------------------------------------
// Coven roster (pure) — who is present in the group
// ---------------------------------------------------------------------------

/** One coven participant for {@link renderCovenRoster}. Framework-free shape so
 *  the helper stays DOM-/React-free; the view maps its resolved familiars into
 *  this before calling. */
export type RosterParticipant = {
  id: string;
  name: string;
  /** Familiar role/lane; ignored for the human. */
  role: string;
  kind: "human" | "familiar";
};

/**
 * Render the coven roster a familiar needs to know who else is in the room.
 *
 * Without this, each familiar resumes a private 1:1 session and cannot see its
 * co-participants — so it answers "how many are here?" with "two: you and me"
 * even in a 3-way coven. The block names every participant (with role), marks
 * the human `(human)` and the receiving familiar `(you)`, and instructs the
 * model to count everyone present.
 *
 * Third-person and framework-free. Composed into the `prompt` (after the
 * harness-loaded identity, before the user text), so it is task context that
 * never overrides the familiar's own declared identity. Returns "" for a
 * degenerate roster (≤1 participant) so 1:1 sends are byte-identical to before.
 */
export function renderCovenRoster(
  participants: RosterParticipant[],
  receivingFamiliarId: string,
): string {
  if (participants.length <= 1) return "";
  const lines = participants.map((p) => {
    if (p.kind === "human") return `- ${p.name} (human)`;
    const role = p.role.trim() ? ` — ${p.role.trim()}` : "";
    const you = p.id === receivingFamiliarId ? " (you)" : "";
    return `- ${p.name}${role}${you} [familiar-id: ${p.id}]`;
  });
  return [
    "<coven_roster>",
    'You are in a group chat ("coven") with these participants:',
    ...lines,
    "When asked who is present or how many are in this chat, count everyone listed above (including yourself and the human).",
    "When addressing another familiar in this coven, tag them with @ followed by their exact display name as listed above.",
    "</coven_roster>",
  ].join("\n");
}

export type CovenRoundtablePromptArgs = {
  participants: RosterParticipant[];
  receivingFamiliarId: string;
  userText: string;
  targeted: boolean;
  /** Shared conversation topic, relayed to every participant when set. */
  topic?: string;
  /** Shared conversation goal, relayed to every participant when set. */
  goal?: string;
};

/**
 * Render the shared conversation brief (topic + goal) every participant sees.
 *
 * Pairs with {@link renderCovenRoster}: the roster says *who* is present, this
 * says *what* the group is discussing and *why*. Third-person and
 * framework-free; returns "" when neither field is set so sends without a
 * brief are byte-identical to before.
 */
export function renderCovenBrief(topic?: string, goal?: string): string {
  const parts: string[] = [];
  const t = topic?.trim();
  const g = goal?.trim();
  if (t) parts.push(`Topic: ${t}`);
  if (g) parts.push(`Goal: ${g}`);
  if (parts.length === 0) return "";
  return [
    "<coven_brief>",
    "Shared context for this conversation:",
    ...parts,
    "Keep your reply relevant to this shared context.",
    "</coven_brief>",
  ].join("\n");
}

const COVEN_DELEGATION_PROMPT_LINES = [
  "Do not merely suggest that the human ask another familiar to do something.",
  "When the human explicitly asks you to give, assign, delegate, or hand off a task to another familiar in this coven, address that familiar directly using their exact @display name and state the concrete task.",
  'After the visible @mention task, append exactly one hidden routing trailer using the roster id: <coven:delegation target="familiar-id">the same concrete task</coven:delegation>.',
  "Only emit that trailer for an explicit delegation request addressed to you; ordinary references to another familiar are not delegations.",
] as const;

/**
 * Build the default group-chat prompt for one familiar.
 *
 * The first pass through a coven should preserve distinct voices: every
 * participant receives the same human request in parallel, plus a compact
 * roster and explicit "answer independently" framing. Cross-familiar transcript
 * relay is reserved for future explicit debate/synthesis modes; dumping peer
 * replies into the default prompt makes later familiars converge toward a
 * blended consensus voice.
 */
export function renderCovenRoundtablePrompt(args: CovenRoundtablePromptArgs): string {
  const roster = renderCovenRoster(args.participants, args.receivingFamiliarId);
  const brief = renderCovenBrief(args.topic, args.goal);
  const mode = [
    "<coven_roundtable>",
    args.targeted
      ? "You were directly mentioned in this coven. Answer the human's request as yourself."
      : "This is an independent first-pass group reply. Other familiars receive the same human request in parallel.",
    "Answer from your own identity, role, and judgment.",
    "Do not summarize, predict, imitate, or speak for other familiars.",
    ...COVEN_DELEGATION_PROMPT_LINES,
    "</coven_roundtable>",
  ].join("\n");
  return [roster, brief, mode, args.userText.trim()].filter(Boolean).join("\n\n");
}

export type CovenRoundRobinPromptArgs = CovenRoundtablePromptArgs & {
  transcript: GroupTurn[];
  familiarNames: MentionableFamiliar[];
};

/** Build one sequential reply prompt with settled peer context. */
export function renderCovenRoundRobinPrompt(args: CovenRoundRobinPromptArgs): string {
  const roster = renderCovenRoster(args.participants, args.receivingFamiliarId);
  const brief = renderCovenBrief(args.topic, args.goal);
  const context = renderCovenContext(args.transcript, args.receivingFamiliarId, args.familiarNames);
  const mode = [
    "<coven_round_robin>",
    args.targeted
      ? "You were directly mentioned in this coven's round-robin conversation."
      : "You are taking your turn in this coven's round-robin conversation.",
    "Read the other participants' completed replies provided below, then answer as yourself.",
    "Use your own identity, role, and judgment. You may agree, disagree, extend, or redirect the discussion.",
    "Do not imitate another familiar or present their words as your own.",
    ...COVEN_DELEGATION_PROMPT_LINES,
    "</coven_round_robin>",
  ].join("\n");
  return [roster, brief, mode, context, args.userText.trim()].filter(Boolean).join("\n\n");
}

export type CovenReplyRunner = (
  reply: GroupReply,
  settledBefore: GroupReply[],
) => Promise<GroupReply>;

/** What the operator decided about the next familiar in the ordered queue. */
export type CovenTurnDecision = "run" | "stop";

/**
 * Consulted immediately before each round-robin turn starts, so Pause can hold
 * the queue between turns. Resolving `"run"` (the default when no gate is
 * supplied) is the previous behaviour exactly; a gate that never resolves is a
 * paused queue, and resolving `"stop"` ends the run without starting the turn.
 *
 * Broadcast never consults it: every familiar in a broadcast has already
 * started, so there is no "before the next turn" for a decision to land in —
 * stopping one there is per-agent Stop, not a queue decision.
 */
export type CovenTurnGate = (reply: GroupReply) => Promise<CovenTurnDecision>;

/**
 * Dispatch one Coven turn. Broadcast starts every reply together. Round robin
 * waits for each reply before starting the next and exposes the settled prefix
 * to the prompt builder. Aborted queued replies are settled as cancelled without
 * invoking the runner, so Stop cannot leak another request after cancellation.
 */
export async function runCovenReplySchedule(args: {
  mode: CovenResponseMode;
  replies: GroupReply[];
  signal: AbortSignal;
  runReply: CovenReplyRunner;
  onCancelled?: (reply: GroupReply) => void;
  /** Round robin only — see {@link CovenTurnGate}. */
  gate?: CovenTurnGate;
}): Promise<GroupReply[]> {
  if (args.mode === "broadcast") {
    return Promise.all(args.replies.map((reply) => args.runReply(reply, [])));
  }

  const settled: GroupReply[] = [];
  // Once the gate says stop, every remaining familiar is skipped rather than
  // re-gated — asking again per familiar would prompt N times for one decision.
  let stopped = false;
  const cancel = (reply: GroupReply, outcome: "stopped" | "skipped"): GroupReply => ({
    ...reply,
    status: "error" as const,
    error: "cancelled",
    outcome,
    activity: undefined,
    activityKind: undefined,
  });
  for (const reply of args.replies) {
    if (args.signal.aborted || stopped) {
      const cancelled = cancel(reply, "skipped");
      settled.push(cancelled);
      args.onCancelled?.(cancelled);
      continue;
    }
    const decision = args.gate ? await args.gate(reply) : "run";
    // The gate can await an operator decision for as long as a pause lasts, so
    // re-check abort on the way out — Stop during a pause must not then start
    // the very turn the pause was holding.
    if (decision === "stop" || args.signal.aborted) {
      stopped = decision === "stop";
      const cancelled = cancel(reply, "skipped");
      settled.push(cancelled);
      args.onCancelled?.(cancelled);
      continue;
    }
    settled.push(await args.runReply(reply, [...settled]));
  }
  return settled;
}

// ---------------------------------------------------------------------------
// Coven relay (pure) — what other familiars just said
// ---------------------------------------------------------------------------

/** Max prior user-rounds of cross-familiar transcript to relay into a prompt.
 *  Token growth is ~quadratic (coven size × rounds), so window conservatively;
 *  oldest rounds are dropped first. */
export const COVEN_RELAY_WINDOW = 3;

function escapeCovenPromptText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/"/g, "\\u0022")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e");
}

/**
 * Render the recent coven transcript for ONE receiving familiar, so it can see
 * and build on what the OTHER participants just said (the roster says who is
 * present; this says what was said). Pairs with {@link renderCovenRoster}.
 *
 * Third-person, named, with an explicit stay-yourself guard (Coven canon).
 * Excludes the receiving familiar's own turns (already in its resumed session),
 * keeps only settled non-empty replies, and windows to the last N rounds. The
 * The caller strips next-path controls; this helper strips delegation controls
 * itself so hidden routing markup can never enter another familiar's prompt.
 * Returns "" when there is nothing to relay.
 */
export function renderCovenContext(
  transcript: GroupTurn[],
  receivingFamiliarId: string,
  participants: MentionableFamiliar[],
  opts?: { window?: number },
): string {
  const window = Math.max(0, opts?.window ?? COVEN_RELAY_WINDOW);
  if (window === 0) return "";
  const nameOf = (id: string): string =>
    participants.find((p) => p.id === id)?.name ?? id;

  type Round = { user: GroupUserTurn; replies: GroupReply[] };
  const rounds: Round[] = [];
  const byUserId = new Map<string, Round>();
  for (const turn of transcript) {
    if (turn.role === "user") {
      const round: Round = { user: turn, replies: [] };
      rounds.push(round);
      byUserId.set(turn.id, round);
    } else {
      byUserId.get(turn.replyTo)?.replies.push(turn);
    }
  }

  const kept = rounds
    .map((r) => ({
      user: r.user,
      replies: r.replies
        .map((rep) => ({ ...rep, text: extractCovenDelegations(rep.text).visible.trim() }))
        .filter(
          (rep) =>
            rep.status === "done" &&
            rep.text !== "" &&
            rep.familiarId !== receivingFamiliarId,
        ),
    }))
    .filter((r) => r.replies.length > 0);

  if (kept.length === 0) return "";
  const windowed = kept.slice(-window);

  const guard =
    "In this coven, other participants have already responded below. Read what they said, then answer as yourself — in your own identity and lane. You may reference or build on their replies, but do not repeat their words as your own or speak for them.";

  const blocks = windowed.map((r) => {
    const lines: string[] = [`(human) asked: "${escapeCovenPromptText(r.user.text.trim())}"`];
    for (const rep of r.replies) {
      lines.push(`${escapeCovenPromptText(nameOf(rep.familiarId))} said:`);
      lines.push(escapeCovenPromptText(rep.text));
    }
    return lines.join("\n");
  });

  return `<coven_transcript>\n${guard}\n\n${blocks.join("\n\n")}\n</coven_transcript>`;
}

// ---------------------------------------------------------------------------
// Persistence (thin localStorage wrappers — safe to call client-side only)
// ---------------------------------------------------------------------------

export function loadGroups(): CovenGroup[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(GROUPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isCovenGroup).map(normalizeCovenGroup);
  } catch {
    return [];
  }
}

export function saveGroups(groups: CovenGroup[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(GROUPS_KEY, JSON.stringify(groups));
  } catch {
    /* storage full / private mode — keep the in-memory copy */
  }
}

export function loadTranscript(groupId: string): GroupTurn[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(TRANSCRIPTS_KEY_PREFIX + groupId);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    // Cap on load too so a legacy oversized transcript shrinks the first time
    // it is opened instead of being re-serialized whole on every save.
    if (!Array.isArray(parsed)) return [];
    return capTranscript(parsed as GroupTurn[], TRANSCRIPT_CAP).map(turn =>
      turn.role === "assistant" ? closeGroupReplyStream(turn) : turn,
    );
  } catch {
    return [];
  }
}

/**
 * Keep at most the trailing `max` turns, then drop any leading assistant
 * replies whose user turn fell off the front — an orphaned reply has no
 * thread to render under, so persisting it would only strand invisible data.
 * Pure and exported for tests.
 */
export function capTranscript(turns: GroupTurn[], max: number): GroupTurn[] {
  const tail = turns.length > max ? turns.slice(turns.length - max) : turns;
  const firstUser = tail.findIndex((t) => t.role === "user");
  if (firstUser <= 0) return firstUser === 0 ? tail : [];
  return tail.slice(firstUser);
}

export function saveTranscript(groupId: string, turns: GroupTurn[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      TRANSCRIPTS_KEY_PREFIX + groupId,
      JSON.stringify(capTranscript(turns, TRANSCRIPT_CAP)),
    );
  } catch {
    /* ignore */
  }
}

function isCovenGroup(value: unknown): value is CovenGroup {
  if (!value || typeof value !== "object") return false;
  const g = value as Record<string, unknown>;
  return (
    typeof g.id === "string" &&
    typeof g.name === "string" &&
    Array.isArray(g.familiarIds) &&
    typeof g.sessions === "object" &&
    g.sessions !== null
  );
}

function normalizeCovenGroup(group: CovenGroup): CovenGroup {
  const responseMode: CovenResponseMode = COVEN_RESPONSE_MODES.includes(group.responseMode)
    ? group.responseMode
    : "broadcast";
  const normalized = { ...group } as CovenGroup & { nextRoundRobinLeadId?: unknown };
  delete normalized.nextRoundRobinLeadId;
  return {
    ...normalized,
    responseMode,
    // Details fields are optional and later additions: absent on legacy groups
    // (stays undefined), and non-string garbage is dropped rather than crashing
    // the details drawer.
    subject: typeof group.subject === "string" ? group.subject : undefined,
    summary: typeof group.summary === "string" ? group.summary : undefined,
    // Shared topic/goal follow the same later-addition rules as details.
    topic: typeof group.topic === "string" ? group.topic : undefined,
    goal: typeof group.goal === "string" ? group.goal : undefined,
    projectId:
      typeof group.projectId === "string" && group.projectId.trim()
        ? group.projectId.trim()
        : undefined,
  };
}
