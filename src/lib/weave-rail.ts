// View-model logic for the Phase 4 weave rail + thread pane (spec:
// coven-threads specs/PHASE-4-CAVE-SURFACES.md §4 rendering rules).
//
// Everything here is pure so the fail-closed rules are testable without a
// DOM: envelopes in, render states out. Components render exactly what this
// module derives — they never re-interpret raw source data.

import {
  isStale,
  type CoherenceView,
  type DegradedFamiliarView,
  type TensionView,
  type ThreadsEnvelope,
  type ThreadsMeta,
  type ThreadView,
  type AuditEntryView,
  type WeaveListEntry,
  type WeaveDetail,
  type WeaveSummary,
} from "./threads-read.ts";
import type { IconName } from "./icon";

// ---------------------------------------------------------------------------
// Status pills. Every pill traces to a predicate result (evidence-first);
// "blocked" is the fail-closed treatment for anything unverifiable.

/**
 * `awaiting` and `neutral` are queue tones, not tension states: a proposal
 * that is merely waiting on you is not a health verdict about a weave, and it
 * must not borrow the success/warning vocabulary that means one.
 */
export type PillTone =
  | "holds"
  | "frayed"
  | "snapped"
  | "blocked"
  | "stale"
  | "awaiting"
  | "neutral";

export type TensionPill = {
  tone: PillTone;
  label: string;
  /** One-line, referent-bound explanation (§5 glossary). */
  detail: string;
  /** Icon token (phosphor name), decorative only. */
  icon: IconName;
};

export function pillForTension(tension: TensionView): TensionPill {
  switch (tension.state) {
    case "holds":
      return {
        tone: "holds",
        label: "Holds",
        detail: "Every required check passed, so this writer may change this file.",
        icon: "ph:check-circle",
      };
    case "frayed":
      return {
        tone: "frayed",
        label: "Frayed",
        detail: "A check failed. Writes to this file wait for your approval until it is repaired.",
        icon: "ph:warning",
      };
    case "snapped":
      return {
        tone: "snapped",
        label: "Snapped",
        detail: "This binding is cut. The file stays read-only until its writer is granted authority again.",
        icon: "ph:x-circle",
      };
    case "stale":
      return {
        tone: "stale",
        label: "Stale",
        detail: "Observed too long ago to count as current. Showing the last-known state; decisions wait.",
        icon: "ph:clock-countdown",
      };
    case "unknown":
    default:
      // R1: unknown renders blocked, never healthy-by-default.
      return {
        tone: "blocked",
        label: "Blocked",
        detail: "Cave cannot verify this thread, so it is treated as blocked until evidence arrives.",
        icon: "ph:shield-slash",
      };
  }
}

export function pillForCoherence(coherence: WeaveSummary["coherence"]): TensionPill {
  switch (coherence) {
    case "coherent":
      return {
        tone: "holds",
        label: "Coherent",
        detail: "Every thread holds, so each protected file has one verified writer.",
        icon: "ph:check-circle",
      };
    case "degraded":
      return {
        tone: "frayed",
        label: "Degraded",
        detail: "Some protected files are read-only until repaired. The familiar keeps working elsewhere.",
        icon: "ph:warning",
      };
    case "broken":
      return {
        tone: "snapped",
        label: "Broken",
        detail: "This weave does not hold, so nothing can be written through it.",
        icon: "ph:x-circle",
      };
    case "unknown":
    default:
      return {
        tone: "blocked",
        label: "Blocked",
        detail: "Cave cannot verify this weave, so it is treated as blocked, never as healthy.",
        icon: "ph:shield-slash",
      };
  }
}

// ---------------------------------------------------------------------------
// Surface state from an envelope (§3.8/§3.9 + rules R3, R4, R8, R9).

export type SurfaceBanner = {
  kind: "fixture-data" | "stale" | "blocked";
  message: string;
};

export type SurfaceState<T> =
  | { kind: "loading" }
  | { kind: "blocked"; why: string; message: string; meta: ThreadsMeta | null }
  | { kind: "ready"; data: T; meta: ThreadsMeta; banners: SurfaceBanner[] };

const BLOCKED_MESSAGES: Record<string, string> = {
  "daemon-unreachable": "The coven daemon did not answer. Nothing here can be verified right now.",
  "daemon-unavailable": "No daemon is available to verify against.",
  "daemon-endpoint-missing": "The daemon answered but does not expose weave state yet.",
  "daemon-timeout": "The daemon timed out. Showing nothing rather than guessing.",
  "no-fixture": "No fixture data found — cannot verify anything in daemon-absent mode.",
  "no-audit-store": "The audit store is missing or unreadable.",
  unparseable: "The source answered with something this surface cannot verify.",
  "meta-missing": "The response carried no freshness metadata — treated as unverifiable.",
  "not-found": "Nothing by that id — rendered as blocked, not as empty.",
};

export function blockedMessage(why: string | undefined): string {
  return (why && BLOCKED_MESSAGES[why]) ?? "Cannot verify this state — treated as blocked.";
}

function isEnvelopeShaped(value: unknown): value is ThreadsEnvelope<unknown> {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return "data" in v && "blocked" in v && typeof v.meta === "object" && v.meta !== null;
}

/**
 * Derive the render state for a surface from a raw fetch payload.
 * Fail-closed at every step:
 * - not envelope-shaped or meta missing -> blocked (R8, contract violation)
 * - envelope.blocked -> blocked with its named why
 * - past staleAfter -> ready with a stale banner (R9); the caller re-fetches
 * - fixtures adapter -> honest "fixture data" banner (§1)
 */
export function surfaceStateFromPayload<T>(payload: unknown, now: Date = new Date()): SurfaceState<T> {
  if (!isEnvelopeShaped(payload)) {
    return { kind: "blocked", why: "meta-missing", message: blockedMessage("meta-missing"), meta: null };
  }
  const envelope = payload as ThreadsEnvelope<T>;
  const meta = envelope.meta;
  if (
    typeof meta.observedAt !== "string" ||
    typeof meta.staleAfter !== "string" ||
    typeof meta.sourceCursor !== "string" ||
    !Number.isFinite(Date.parse(meta.observedAt)) ||
    !Number.isFinite(Date.parse(meta.staleAfter)) ||
    Date.parse(meta.staleAfter) < Date.parse(meta.observedAt) ||
    meta.sourceCursor.trim().length === 0 ||
    typeof meta.verified !== "boolean" ||
    (meta.adapter !== "daemon" && meta.adapter !== "fixtures")
  ) {
    return { kind: "blocked", why: "meta-missing", message: blockedMessage("meta-missing"), meta: null };
  }
  if (envelope.blocked || envelope.data === null) {
    const why = envelope.why ?? "unparseable";
    return { kind: "blocked", why, message: blockedMessage(why), meta };
  }
  if (meta.verified !== true) {
    // R8: an unverified success is a contract violation — blocked.
    return { kind: "blocked", why: "meta-missing", message: blockedMessage("meta-missing"), meta };
  }
  return { kind: "ready", data: envelope.data, meta, banners: bannersFor(meta, now) };
}

/**
 * Split a batched weave audit (#6750) into one state per thread. Each thread
 * is judged on its own envelope, so a blocked lineage stays blocked beside a
 * verified one. A blocked batch blocks every thread with its reason, and a
 * thread the batch doesn't mention is blocked too — never a verified empty.
 */
export function auditStatesFromBatch(
  payload: unknown,
  threadIds: string[],
  now: Date = new Date(),
): Map<string, SurfaceState<AuditEntryView[]>> {
  const batch = surfaceStateFromPayload<{ threads?: unknown }>(payload, now);
  const result = new Map<string, SurfaceState<AuditEntryView[]>>();
  for (const id of threadIds) {
    if (batch.kind !== "ready") {
      result.set(id, batch.kind === "loading" ? batch : { ...batch });
      continue;
    }
    const threads = batch.data.threads;
    const inner =
      typeof threads === "object" && threads !== null ? (threads as Record<string, unknown>)[id] : undefined;
    result.set(
      id,
      inner === undefined
        ? { kind: "blocked", why: "unparseable", message: "This thread's audit was missing from the weave's read.", meta: batch.meta }
        : surfaceStateFromPayload<AuditEntryView[]>(inner, now),
    );
  }
  return result;
}

function bannersFor(meta: ThreadsMeta, now: Date): SurfaceBanner[] {
  const banners: SurfaceBanner[] = [];
  if (meta.adapter === "fixtures") {
    banners.push({
      kind: "fixture-data",
      message: "Fixture data — the daemon is not wired in yet. Approvals are disabled.",
    });
  }
  if (isStale(meta, now)) {
    banners.push({
      kind: "stale",
      message: "This view is past its freshness window — showing last-known state.",
    });
  }
  return banners;
}

// ---------------------------------------------------------------------------
// Freshness over time (#6745). A response is judged fresh when it arrives,
// but a page left open keeps showing it. These re-judge it against the clock
// so the stale banner (R9) appears at staleAfter without waiting for another
// fetch, and so the view knows when to read again.

/** Re-derive a ready state's banners at `now`. Loading and blocked pass through. */
export function withFreshness<T>(state: SurfaceState<T>, now: Date): SurfaceState<T> {
  if (state.kind !== "ready") return state;
  const banners = bannersFor(state.meta, now);
  const same =
    banners.length === state.banners.length &&
    banners.every((banner, i) => banner.kind === state.banners[i]?.kind);
  return same ? state : { ...state, banners };
}

/** Milliseconds until a ready state goes stale; 0 once it has; null when not ready. */
export function msUntilStale(state: SurfaceState<unknown>, now: Date): number | null {
  if (state.kind !== "ready") return null;
  const staleAfter = Date.parse(state.meta.staleAfter);
  if (!Number.isFinite(staleAfter)) return 0;
  return Math.max(staleAfter - now.getTime(), 0);
}

/** A verified read older than this is re-read even inside its freshness window. */
export const REVALIDATE_INTERVAL_MS = 60_000;

/**
 * Background reads never come closer together than this, even when a source
 * answers with a state that is already stale — that must show the stale
 * banner, not turn the page into a polling loop.
 */
export const MIN_REVALIDATE_GAP_MS = 5_000;

/**
 * Whether to read again in the background: only for a page someone can see,
 * only after a first read settled, never while one is already in flight, and
 * then when the state has gone stale or the interval has passed.
 */
export function shouldRevalidate(input: {
  state: SurfaceState<unknown>;
  now: Date;
  lastAttemptAt: number;
  visible: boolean;
  inFlight: boolean;
}): boolean {
  if (!input.visible || input.inFlight || input.state.kind === "loading") return false;
  const sinceLast = input.now.getTime() - input.lastAttemptAt;
  if (sinceLast < MIN_REVALIDATE_GAP_MS) return false;
  if (sinceLast >= REVALIDATE_INTERVAL_MS) return true;
  return msUntilStale(input.state, input.now) === 0;
}

/** Approvals and other decisions are disabled whenever the surface cannot verify freshly (R3/R5/R9). */
export function decisionsEnabled(state: SurfaceState<unknown>): boolean {
  return state.kind === "ready" && state.banners.length === 0;
}

// ---------------------------------------------------------------------------
// Trace-to-source (OpenTrust trace-detail shape): every status pill opens the
// evidence that produced it — predicate result, commitment hash, cursor,
// observation time. Descriptor content never appears here (it is derived).

export type StatusTrace = {
  /** What the predicate/tension evidence was. */
  evidence: string[];
  /** Where it came from. */
  source: { cursor: string; observedAt: string; adapter: string };
};

export function traceForWeave(weave: WeaveSummary, meta: ThreadsMeta): StatusTrace {
  const rollup = weave.tensionRollup;
  const evidence = [
    `coherence: ${weave.coherence} (predicate result)`,
    `tension rollup: ${rollup.state} (worst of ${weave.threadCount} thread${weave.threadCount === 1 ? "" : "s"})`,
    `weave_hash: ${weave.weaveHash || "(unavailable)"}`,
  ];
  if (weave.degradedSurfaces.length > 0) {
    evidence.push(`degraded surfaces: ${weave.degradedSurfaces.join(", ")}`);
  }
  return {
    evidence,
    source: { cursor: meta.sourceCursor, observedAt: meta.observedAt, adapter: meta.adapter },
  };
}

export function traceForDegradedFamiliar(degraded: DegradedFamiliarView, meta: ThreadsMeta): StatusTrace {
  return {
    evidence: [
      `familiar: ${degraded.familiarId}`,
      `reason: ${degraded.reason}`,
      `error: ${degraded.error}`,
      "ward config unreadable — fail-closed",
    ],
    source: { cursor: meta.sourceCursor, observedAt: meta.observedAt, adapter: meta.adapter },
  };
}

export function traceForTension(tension: TensionView, meta: ThreadsMeta): StatusTrace {
  const evidence: string[] = [`tension: ${tension.state}`];
  if (tension.state === "frayed") {
    evidence.push(
      `reason: ${tension.reason.kind}${tension.reason.missingKind ? ` (${tension.reason.missingKind})` : ""}`,
      `blamed strand: ${tension.strand ?? "(missing required strand)"}`,
      `channel: ${tension.channel ?? "(unrecognized)"}`,
      `detected: ${tension.detectedAt ?? "(unknown time)"}`,
    );
  } else if (tension.state === "snapped") {
    evidence.push(
      `reason: ${tension.reason.kind}`,
      `channel: ${tension.channel ?? "(unrecognized)"}`,
      `at: ${tension.at ?? "(unknown time)"}`,
    );
  } else if (tension.state === "unknown") {
    evidence.push(`why: ${tension.why} — fail-closed`);
  }
  return {
    evidence,
    source: { cursor: meta.sourceCursor, observedAt: meta.observedAt, adapter: meta.adapter },
  };
}

// ---------------------------------------------------------------------------
// Small formatting helpers shared by rail + pane.

export function shortHash(hex: string, length = 12): string {
  if (!hex) return "(unavailable)";
  return hex.length <= length ? hex : `${hex.slice(0, length)}…`;
}

export function channelLabel(channel: string): string {
  return channel.charAt(0).toUpperCase() + channel.slice(1);
}

export type WeaveRailModel = {
  weaves: WeaveSummary[];
  degraded: DegradedFamiliarView[];
  familiars: string[];
};

export function railModel(data: WeaveListEntry[]): WeaveRailModel {
  const weaves = data.filter((entry): entry is WeaveSummary => !("kind" in entry));
  const degraded = data.filter((entry): entry is DegradedFamiliarView => "kind" in entry);
  const familiars = [
    ...new Set(
      [...weaves.map((w) => w.familiarId), ...degraded.map((d) => d.familiarId)].filter(
        (f) => f.length > 0,
      ),
    ),
  ].sort();
  return { weaves, degraded, familiars };
}

// ---------------------------------------------------------------------------
// Rail scoping: search, familiar, and status. The status vocabulary is the
// operator's, not the crate's — "does this ask something of me?" — and it
// derives from coherence so a blocked familiar can never read as healthy.

export type WeaveStatus = "healthy" | "attention" | "blocked";

export function weaveStatus(entry: WeaveListEntry): WeaveStatus {
  // R12: a familiar whose ward config is unreadable is blocked, never healthy.
  if ("kind" in entry) return "blocked";
  if (entry.coherence === "coherent") return "healthy";
  if (entry.coherence === "unknown") return "blocked";
  return "attention";
}

/** Worst-first, then alphabetical — the default selection is the worst weave. */
const COHERENCE_SEVERITY: Record<CoherenceView, number> = {
  broken: 4,
  unknown: 3,
  degraded: 2,
  coherent: 0,
};

export function sortWeavesWorstFirst(weaves: WeaveSummary[]): WeaveSummary[] {
  return rankRailEntries(weaves);
}

/**
 * The rail's own scope: search and status. Which familiars it covers is not
 * part of it: Weaves follows the workspace's global familiar selection
 * (`inFamiliarScope`), the same one Chat and the title bar use.
 */
export type WeaveScope = { query: string; status: WeaveStatus | null };

export const ALL_WEAVES_SCOPE: WeaveScope = { query: "", status: null };

/**
 * Is this entry one of the globally selected familiars? An empty selection is
 * "All familiars". Applied before tallies, ranking and the default selection,
 * so every count on the page describes the rows the rail can show.
 */
export function inFamiliarScope(entry: WeaveListEntry, familiarIds: readonly string[]): boolean {
  return familiarIds.length === 0 || familiarIds.includes(entry.familiarId);
}

/** Says whose weaves the rail shows: "All familiars", "nova", or "nova and sage". */
export function familiarScopeLabel(familiarIds: readonly string[]): string {
  if (familiarIds.length === 0) return "All familiars";
  if (familiarIds.length <= 2) return familiarIds.join(" and ");
  return `${familiarIds.length} familiars`;
}

export function matchesScope(entry: WeaveListEntry, scope: WeaveScope): boolean {
  if (scope.status !== null && weaveStatus(entry) !== scope.status) return false;
  const q = scope.query.trim().toLowerCase();
  if (q === "") return true;
  if (entry.familiarId.toLowerCase().includes(q)) return true;
  // R12: an unreadable familiar has no threads to search; its cause is what
  // the operator sees in the rail, so that is what search can find.
  if ("kind" in entry) return degradedCause(entry).title.toLowerCase().includes(q);
  if (entry.weaveHash.toLowerCase().startsWith(q)) return true;
  // #6748: what the weave binds. The summary carries its threads' surfaces
  // and writers, so this covers every weave, loaded or not.
  const bound = [...entry.degradedSurfaces, ...(entry.surfaces ?? []), ...(entry.writers ?? [])];
  return bound.some((value) => value.toLowerCase().includes(q));
}

/**
 * Why a weave matched a search, when it wasn't by its name or hash: the
 * surface or writer that did, so a row found by "MEMORY.md" says so.
 */
export function searchMatchHint(entry: WeaveListEntry, query: string): string | null {
  const q = query.trim().toLowerCase();
  if (q === "" || "kind" in entry) return null;
  if (entry.familiarId.toLowerCase().includes(q) || entry.weaveHash.toLowerCase().startsWith(q)) return null;
  const surface = [...entry.degradedSurfaces, ...(entry.surfaces ?? [])].find((v) => v.toLowerCase().includes(q));
  if (surface) return `binds ${surface}`;
  const writer = (entry.writers ?? []).find((v) => v.toLowerCase().includes(q));
  return writer ? `written by ${writer}` : null;
}

/**
 * One severity order for the whole rail (#6748). A familiar whose ward can't
 * be read protects nothing verifiably, so it ranks above every weave; weaves
 * then follow coherence. Ties sort by familiar so the order is stable.
 */
const UNREADABLE_SEVERITY = 5;

export function railSeverity(entry: WeaveListEntry): number {
  return "kind" in entry ? UNREADABLE_SEVERITY : COHERENCE_SEVERITY[entry.coherence];
}

export function rankRailEntries<T extends WeaveListEntry>(entries: T[]): T[] {
  return [...entries].sort(
    (a, b) => railSeverity(b) - railSeverity(a) || a.familiarId.localeCompare(b.familiarId),
  );
}

/**
 * The scope a tally applies when pressed. It clears search so the list shows
 * exactly the rows the tally counted (the familiar selection is global, and
 * the tallies already count only its rows). Pending proposals live
 * in the queue, not the rail, so that tally has no rail scope.
 */
export function scopeForTally(key: WeaveTally["key"]): WeaveScope | null {
  switch (key) {
    case "attention":
      return { query: "", status: "attention" };
    case "blocked":
      return { query: "", status: "blocked" };
    case "clear":
      return { ...ALL_WEAVES_SCOPE };
    case "pending":
      return null;
  }
}

/**
 * Integrity overview. Only a count that asks something of the operator earns a
 * slot — an all-clear surface says so in a phrase rather than printing three
 * zeroes, so a non-zero number always means "look here".
 */
export type WeaveTally = {
  key: "attention" | "blocked" | "pending" | "clear";
  label: string;
  value: number;
};

export function weaveTallies(entries: WeaveListEntry[], pendingCount: number): WeaveTally[] {
  const counts = { healthy: 0, attention: 0, blocked: 0 };
  for (const entry of entries) counts[weaveStatus(entry)] += 1;
  const tallies: WeaveTally[] = [];
  if (counts.attention > 0) tallies.push({ key: "attention", label: "need attention", value: counts.attention });
  if (counts.blocked > 0) tallies.push({ key: "blocked", label: "unverifiable", value: counts.blocked });
  if (pendingCount > 0) tallies.push({ key: "pending", label: "awaiting you", value: pendingCount });
  if (tallies.length === 0) {
    tallies.push({
      key: "clear",
      label: `of ${entries.length} weave${entries.length === 1 ? "" : "s"} hold`,
      value: entries.length,
    });
  }
  return tallies;
}

/**
 * The weave detail's one-sentence verdict. It states what holds, what does
 * not, and what the operator can still rely on — never a bare status word.
 */
export type Verdict = {
  /** What this means for writes, in one short sentence or two. */
  consequence: string;
  /** What the operator can do about it; null when nothing is asked. */
  next: string | null;
};

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * The weave detail's verdict (#6749): a consequence line, then a separate
 * next step. It never says healthy without a coherent predicate (R1), and
 * the technical detail it leaves out is in the trace.
 */
export function weaveVerdict(weave: WeaveDetail): Verdict {
  const n = weave.threadCount;
  const threads = `${n} thread${n === 1 ? "" : "s"}`;
  switch (weave.coherence) {
    case "coherent":
      return { consequence: `All ${threads} hold, so every protected file has one verified writer.`, next: null };
    case "degraded": {
      const names = weave.degradedSurfaces;
      const readOnly =
        names.length === 0
          ? "One protected file is read-only"
          : `${joinNames(names)} ${names.length === 1 ? "is" : "are"} read-only`;
      const holding = Math.max(n - names.length, 0);
      return {
        consequence: `${readOnly} until repaired. ${holding} of ${threads} still hold, so ${weave.familiarId} keeps working elsewhere.`,
        next: "Open the frayed thread below to see which check failed.",
      };
    }
    case "broken":
      return {
        consequence: "This weave does not hold, so nothing can be written through it.",
        next: "Trace it to source to see which threads failed.",
      };
    default:
      return {
        consequence: "Cave can't verify this weave, so nothing here is shown as healthy.",
        next: "Check that the Coven daemon is running, then Refresh.",
      };
  }
}

export type ThreadVerdict = Verdict & {
  tone: "holds" | "frayed" | "snapped" | "blocked";
  icon: IconName;
};

/** One thread's verdict, shown where its pill is (#6749). */
export function threadVerdict(thread: ThreadView): ThreadVerdict {
  const tension = thread.tension;
  switch (tension.state) {
    case "holds":
      return {
        tone: "holds",
        icon: "ph:check-circle",
        consequence: `Every required check passed, so ${thread.writer} may write ${thread.surface}.`,
        next: null,
      };
    case "frayed":
      return {
        tone: "frayed",
        icon: "ph:warning",
        consequence: `Writes to ${thread.surface} wait for your approval until a check passes again.`,
        next: "Open the strands below to see what changed.",
      };
    case "snapped":
      return {
        tone: "snapped",
        icon: "ph:x-circle",
        consequence: `${thread.surface} is read-only. This binding was cut.`,
        next: `Grant ${thread.writer} authority again in Coven to restore writes.`,
      };
    case "stale":
      return {
        tone: "blocked",
        icon: "ph:clock-countdown",
        consequence: "This was observed too long ago to count as current.",
        next: "Refresh to read it again.",
      };
    default:
      return {
        tone: "blocked",
        icon: "ph:shield-slash",
        consequence: "Cave can't verify this thread, so no write through it counts as authorized.",
        next: "Check that the Coven daemon is running, then Refresh.",
      };
  }
}

/** "How to read this page" (#6749): every term the surface still shows. */
export const WEAVES_GLOSSARY: { term: string; meaning: string }[] = [
  { term: "Weave", meaning: "A familiar's set of rules for who may change its protected memory files." },
  { term: "Thread", meaning: "One rule in a weave: one protected file and the one writer allowed to change it." },
  { term: "Strand", meaning: "One piece of evidence behind a thread, such as a content hash or a signature." },
  { term: "Holds", meaning: "Every required check passed. Writes through the thread are authorized." },
  { term: "Frayed", meaning: "A check failed. Writes wait for your approval until it is repaired." },
  { term: "Snapped", meaning: "The binding was cut. The file is read-only until authority is granted again." },
  { term: "Blocked", meaning: "Cave can't verify it, so it is never shown as healthy and decisions are off." },
  { term: "Proposal", meaning: "A write that was held back for your decision. Approving it asks Coven to check it again." },
  { term: "Trace to source", meaning: "The raw evidence behind a status: hashes, reasons, and where and when it was read." },
];

export type ThreadPaneModel = {
  weave: WeaveDetail;
  /** Threads sorted worst-first so the operator sees trouble at the top. */
  threads: WeaveDetail["threads"];
};

const PANE_SEVERITY: Record<TensionView["state"], number> = {
  snapped: 4,
  frayed: 3,
  unknown: 2,
  stale: 1,
  holds: 0,
};

export function paneModel(weave: WeaveDetail): ThreadPaneModel {
  const threads = [...weave.threads].sort(
    (a, b) => PANE_SEVERITY[b.tension.state] - PANE_SEVERITY[a.tension.state],
  );
  return { weave, threads };
}

// ---------------------------------------------------------------------------
// Degraded familiar repair (#6744). A familiar whose ward config can't be read
// is blocked (R12) — but "blocked" alone leaves the operator nowhere to go.
// These builders turn the daemon's sanitized error into one named cause per
// group and one repair path per familiar. They never produce threads: a
// repair model describes what to change, not what the familiar may write.

export type DegradedCauseId = "retired-invariants" | "backup-invariants" | "other";

export type DegradedCause = {
  /** Group key: familiars with the same key share one cause and one fix. */
  key: string;
  id: DegradedCauseId;
  /** Short plain-language headline for the rail group. */
  title: string;
  /** What is wrong, in a sentence, without the daemon's vocabulary. */
  explanation: string;
};

const RETIRED_INVARIANTS = /retired \[protected\]\.invariants remnant|v0\.1 \[protected\]\.invariants remnant/;
const BACKUP_INVARIANTS = /ward\.toml\.v01\.bak carries identity invariant declarations/;

export function degradedCause(entry: DegradedFamiliarView): DegradedCause {
  if (RETIRED_INVARIANTS.test(entry.error)) {
    return {
      key: `${entry.reason}:retired-invariants`,
      id: "retired-invariants",
      title: "Ward config uses a retired format",
      explanation:
        "ward.toml still lists identity rules under [protected].invariants, a format Coven no longer reads. Until they move to [[identity_invariant]] tables, Coven can't load this familiar's protection rules.",
    };
  }
  if (BACKUP_INVARIANTS.test(entry.error)) {
    return {
      key: `${entry.reason}:backup-invariants`,
      id: "backup-invariants",
      title: "Identity rules were left in a backup",
      explanation:
        "A migration backup (ward.toml.v01.bak) holds identity rules that the active ward.toml doesn't declare. Coven won't guess which rules should apply, so it can't load this familiar's protection rules.",
    };
  }
  return {
    key: `${entry.reason}:${entry.error}`,
    id: "other",
    title: "Ward config can't be read",
    explanation:
      "Coven couldn't parse this familiar's ward.toml, so it can't verify what the familiar is allowed to write.",
  };
}

export type DegradedGroup = { cause: DegradedCause; entries: DegradedFamiliarView[] };

/** Largest group first, then by headline; familiars by name inside a group. */
export function groupDegradedByCause(entries: DegradedFamiliarView[]): DegradedGroup[] {
  const groups = new Map<string, DegradedGroup>();
  for (const entry of entries) {
    const cause = degradedCause(entry);
    const group = groups.get(cause.key);
    if (group) group.entries.push(entry);
    else groups.set(cause.key, { cause, entries: [entry] });
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      entries: [...group.entries].sort((a, b) => a.familiarId.localeCompare(b.familiarId)),
    }))
    .sort((a, b) => b.entries.length - a.entries.length || a.cause.title.localeCompare(b.cause.title));
}

export type RepairModel = {
  cause: DegradedCause;
  /** The daemon's sanitized error, verbatim — what Coven actually said. */
  reported: string;
  /** Retired declarations still to move, when the daemon counted them. */
  declarationCount: number | null;
  /** Ordered steps; the last one always returns to Check again. */
  steps: string[];
  /** Copyable TOML showing the target shape, when the cause has one. */
  example: string | null;
};

const IDENTITY_INVARIANT_EXAMPLE = `[[identity_invariant]]
fact = "name"
operator = "equals"
expected = "<familiar name>"

[[identity_invariant]]
fact = "person"
operator = "equals"
expected = "<your name>"`;

export function repairModel(entry: DegradedFamiliarView): RepairModel {
  const cause = degradedCause(entry);
  const counted = /\((\d+) declaration\(s\)\)/.exec(entry.error);
  const file = `ward.toml in ${entry.familiarId}'s workspace (usually ~/.coven/workspaces/familiars/${entry.familiarId}/)`;
  const finish = "Save the file, then choose Check again.";
  const rules =
    "Add each rule back as an [[identity_invariant]] table with fact, operator and expected. Rules for name and person are both required; supported facts are name, person, pronouns, purpose and coven, and operators are equals and includes.";
  let steps: string[];
  if (cause.id === "retired-invariants") {
    steps = [`Open ${file}.`, "Remove the invariants entries under [protected].", rules, finish];
  } else if (cause.id === "backup-invariants") {
    steps = [
      `Open ward.toml.v01.bak beside the ${file}.`,
      "Copy the identity rules you still want out of the backup.",
      rules,
      finish,
    ];
  } else {
    steps = [`Open ${file}.`, "Fix the problem Coven reported below.", finish];
  }
  return {
    cause,
    reported: entry.error,
    declarationCount: counted ? Number(counted[1]) : null,
    steps,
    example: cause.id === "other" ? null : IDENTITY_INVARIANT_EXAMPLE,
  };
}

/** A status filter earns its place only when it can split the list. */
export function statusFilterUseful(entries: WeaveListEntry[]): boolean {
  return new Set(entries.map(weaveStatus)).size > 1;
}

// ---------------------------------------------------------------------------
// URL state (#6746). Selection, the open thread, the rail scope and the map
// presentation live in the query string so a reload, a shared link or Back
// lands where the operator was. Parsing honours only what it recognises and
// drops the rest — a malformed link opens the default view, never a guess.

export type WeavesSelection = { kind: "weave"; id: string } | { kind: "ward"; familiarId: string };

export type WeavesUrlState = {
  selection: WeavesSelection | null;
  /** Only meaningful with a weave selection. */
  thread: string | null;
  scope: WeaveScope;
  view: "map" | "list";
};

const WEAVE_STATUSES: readonly WeaveStatus[] = ["healthy", "attention", "blocked"];

function param(params: URLSearchParams, key: string): string | null {
  const value = params.get(key);
  return value && value.trim().length > 0 ? value : null;
}

export function parseWeavesQuery(search: string): WeavesUrlState {
  const params = new URLSearchParams(search);
  const weave = param(params, "weave");
  const ward = param(params, "ward");
  const status = param(params, "status");
  const selection: WeavesSelection | null = weave
    ? { kind: "weave", id: weave }
    : ward
      ? { kind: "ward", familiarId: ward }
      : null;
  return {
    selection,
    thread: selection?.kind === "weave" ? param(params, "thread") : null,
    scope: {
      query: params.get("q") ?? "",
      status: WEAVE_STATUSES.includes(status as WeaveStatus) ? (status as WeaveStatus) : null,
    },
    view: params.get("view") === "list" ? "list" : "map",
  };
}

/** The query string for a Weaves state, "" for the default view. Keys in a fixed order. */
export function weavesQuery(state: WeavesUrlState): string {
  const params = new URLSearchParams();
  if (state.selection?.kind === "weave") params.set("weave", state.selection.id);
  if (state.selection?.kind === "ward") params.set("ward", state.selection.familiarId);
  if (state.selection?.kind === "weave" && state.thread) params.set("thread", state.thread);
  if (state.scope.query) params.set("q", state.scope.query);
  if (state.scope.status) params.set("status", state.scope.status);
  if (state.view === "list") params.set("view", "list");
  const query = params.toString();
  return query ? `?${query}` : "";
}

/**
 * The way back to Weaves from a page that carried its query (Proposals'
 * `from`). Re-parsed and re-written, so only Weaves' own keys survive and a
 * carried value can never point anywhere but /weaves.
 */
export function weavesHrefFrom(carried: string | null): string {
  if (!carried || !carried.startsWith("?")) return "/weaves";
  return `/weaves${weavesQuery(parseWeavesQuery(carried))}`;
}
