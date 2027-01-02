// Server side of /api/journal/automation — a familiar's daily reflection as a
// native Coven routine (coven.automations.* via coven-automations-client).
//
// Each operation returns `{ status, body }` so the route stays a thin wrapper
// and the logic is testable with an injected daemon transport. A daemon that
// is offline, unconfigured, or too old to know the automations actions maps
// to `{ ok: false, available: false, error }` with 503 — presented precisely
// by the journal pane, never papered over with another execution path.

import {
  runRoutine,
  type AutomationTransport,
} from "@/lib/server/coven-automations-client";
import { readRoutineRun, listRoutineRuns, readRoutineDefinition, type AutomationReadTransport } from "@/lib/server/automation-consumer-reads";
import { createRoutineDraft, reviseRoutineDefinition, pauseRoutine, parseReviewedAutomationSource, type ReviewedAutomationSource } from "@/lib/server/automation-consumer-commands";
import { createHash } from "node:crypto";
import { retainedJournalDefinition } from "./journal-command-intent.ts";
import {
  CovenAutomationsUnavailableError,
  type CovenAutomationsRunPayload,
  type CovenantAutomation,
  type CovenantAutomationDraft,
  type RoutineRun,
} from "@/lib/coven-automations-types";
import {
  DEFAULT_JOURNAL_RUNTIME,
  JOURNAL_ROUTINE_TAG,
  JOURNAL_ROUTINE_TIMEOUT_MINUTES,
  buildJournalRoutinePrompt,
  diagnoseJournalRunFailure,
  isJournalRoutinePromptCurrent,
  isJournalRuntime,
  isValidRoutineTime,
  journalRRule,
  journalRoutineId,
  parseJournalRRule,
  type JournalRunFailure,
  type JournalRuntime,
} from "@/lib/journal-automation";
import path from "node:path";
import { callDaemon } from "@/lib/coven-daemon";
import { caveHome } from "@/lib/coven-paths";
import { dateSlug } from "@/lib/daily-report";
import { ensureFamiliarJournalDir, isJournalFamiliarId, readJournalEntry } from "@/lib/server/journal-store";
import { JOURNAL_CONTEXT_SCRIPT, installRoutineScript } from "@/lib/server/routine-scripts";

export type JournalRoutineView = CovenantAutomation & { hour: number | null; minute: number | null; revision?: number; reviewedSource?: ReviewedAutomationSource };

export type JournalAutomationBody = {
  ok: boolean;
  /** False only when the daemon's automations service cannot be reached. */
  available: boolean;
  routine?: JournalRoutineView | null;
  lastRun?: RoutineRun | null;
  lastRunUnavailable?: boolean;
  watchedRun?: { id: string; status: RoutineRun["status"]; entry: { date: string; written: boolean } | null } | null;
  /**
   * Whether the last SUCCEEDED run actually wrote the familiar's entry for its
   * day. A harness that is signed out still exits 0, so the daemon records
   * "succeeded" with nothing written; this is the check that tells them
   * apart. Null while running, after a daemon failure, or with no run.
   * A confirmed missing entry changes the displayed status to failed.
   */
  lastRunEntry?: { date: string; written: boolean } | null;
  /**
   * Why the last run failed, read from its session log (quota, sign-in,
   * network, turn budget…). Null unless the last run failed and its log
   * names a reason.
   */
  lastRunFailure?: JournalRunFailure | null;
  /**
   * True when the routine was saved with older reflection instructions. The
   * daemon stores the prompt text, so a routine never picks up improved
   * instructions until it is saved again; the journal pane offers that.
   * Absent when there is no routine.
   */
  promptOutdated?: boolean;
  run?: CovenAutomationsRunPayload;
  error?: string;
  uncertain?: boolean;
  conflict?: boolean;
  currentRevision?: number | null;
};

export type JournalAutomationResult = { status: number; body: JournalAutomationBody };

type SessionPreview = { message?: unknown; level?: unknown };

export type JournalAutomationDeps = {
  transport?: AutomationTransport;
  readTransport?: AutomationReadTransport;
  /** The familiar's workspace, named in the routine prompt. Optional. */
  workspaceDir?: (familiarId: string) => Promise<string | null>;
  /** Creates the routine cwd; defaults to the journal store's helper. */
  ensureJournalDir?: (familiarId: string) => Promise<string>;
  /** Reads the familiar's entry for a day; defaults to the journal store. */
  readEntry?: (date: string, familiarId: string) => Promise<{ exists: boolean; source?: string | null; modified: string | null; entry?: { reflection: string } }>;
  /** The Cave board the prompt reads cards from; null leaves it out. */
  boardPath?: string | null;
  /** Reads a session's log lines; defaults to the daemon's /api/v1/sessions/<id>/log. */
  readSessionLog?: (sessionId: string) => Promise<Array<{ message?: unknown }>>;
  /** Installs `journal-context.sh` and returns its path; defaults to `<caveHome>/routine-scripts`. */
  installContextScript?: () => Promise<string>;
};

export type JournalAutomationPut = {
  familiar: string;
  enabled: boolean;
  /** Whole hour 0–23, or null to keep an existing routine's schedule
   *  (one set elsewhere, e.g. Routines, that isn't a single daily hour). */
  hour: number | null;
  minute: number;
  familiarName: string | null;
  /** Harness to run on; omitted keeps the routine's current one. */
  runtime: JournalRuntime | null;
  mutation: JournalAutomationMutation;
};

export type JournalAutomationMutation = {
  adoptionKey: string;
  source: ReviewedAutomationSource | null;
  expectedRevision?: number;
  timezone: string;
};

function journalMutation(value: unknown, familiar: string): JournalAutomationMutation | null {
  if (!value || typeof value !== "object") return null;
  const mutation = value as JournalAutomationMutation;
  if (typeof mutation.adoptionKey !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{7,199}$/.test(mutation.adoptionKey)
    || typeof mutation.timezone !== "string" || !mutation.timezone || mutation.timezone === "local") return null;
  if (mutation.source === null) return mutation.expectedRevision === undefined ? mutation : null;
  try {
    parseReviewedAutomationSource(mutation.source, journalRoutineId(familiar), mutation.expectedRevision!);
    return mutation;
  } catch { return null; }
}

const RUN_LOOKBACK = 5;

function view(routine: CovenantAutomation): JournalRoutineView {
  const time = parseJournalRRule(routine.rrule);
  return { ...routine, hour: time?.hour ?? null, minute: time?.minute ?? null };
}

function invalid(error: string, status = 400): JournalAutomationResult {
  return { status, body: { ok: false, available: true, error } };
}

/** Map a daemon failure. `listing` marks the first call of an operation, where
 *  a rejection means the daemon does not serve automations at all. */
function failure(err: unknown, listing: boolean): JournalAutomationResult {
  const code = err && typeof err === "object" && "code" in err ? err.code : undefined;
  if (code === "outcome_unknown" || code === "ADOPTION_REPLAY_MISMATCH" || (err && typeof err === "object" && "uncertain" in err && err.uncertain === true)) {
    return { status: 503, body: { ok: false, available: true, uncertain: true, error: "The journal change is unconfirmed. Retry the original request with its original key." } };
  }
  if (code === "REVISION_CONFLICT") {
    const currentRevision = err && typeof err === "object" && "currentRevision" in err && typeof err.currentRevision === "number" ? err.currentRevision : null;
    return { status: 409, body: { ok: false, available: true, conflict: true, currentRevision, error: "This schedule changed in Coven. Review its current settings before saving again." } };
  }
  if (code === "unavailable" || code === "timeout" || code === "capability_unsupported" || code === "unsupported_operation") {
    return { status: 503, body: { ok: false, available: false, error: "Coven cannot serve this journal request." } };
  }
  if (typeof code === "string") return { status: 422, body: { ok: false, available: true, error: `Coven refused the journal change: ${code}` } };
  if (err instanceof CovenAutomationsUnavailableError && (err.degraded || listing)) {
    return {
      status: 503,
      body: { ok: false, available: false, routine: null, lastRun: null, error: err.message },
    };
  }
  if (err instanceof CovenAutomationsUnavailableError) {
    // The daemon is up and refused this definition or run — say so.
    return { status: 422, body: { ok: false, available: true, error: err.message } };
  }
  return {
    status: 500,
    body: { ok: false, available: true, error: err instanceof Error ? err.message : "unknown error" },
  };
}

async function findRoutine(familiarId: string, transport?: AutomationReadTransport): Promise<(CovenantAutomation & { revision: number; reviewedSource: ReviewedAutomationSource }) | null> {
  const id = journalRoutineId(familiarId);
  const source = await readRoutineDefinition(id, transport);
  return source ? { ...source.routine, revision: source.revision, reviewedSource: source } : null;
}

/** Newest run by startedAt; a runs-ledger failure is not a reason to hide the routine. */
async function latestRun(id: string, transport?: AutomationReadTransport): Promise<{ run: RoutineRun | null; unavailable: boolean }> {
  try {
    const runs = await listRoutineRuns(id, RUN_LOOKBACK, transport);
    if (runs.some(run => run.automationId !== id || !Number.isFinite(Date.parse(run.startedAt)))) {
      return { run: null, unavailable: true };
    }
    const run = runs.reduce<RoutineRun | null>(
      (best, run) => (!best || Date.parse(run.startedAt) > Date.parse(best.startedAt) ? run : best),
      null,
    );
    if (run && runs.some(other => other !== run && Date.parse(other.startedAt) === Date.parse(run.startedAt))) {
      return { run: null, unavailable: true };
    }
    return { run, unavailable: false };
  } catch {
    return { run: null, unavailable: true };
  }
}

/** Clock-skew slack when comparing an entry's mtime with the run's start. */
const ENTRY_SKEW_MS = 5_000;

/**
 * Did the last succeeded run leave the familiar's entry for the day it
 * reflects on? Current routines reflect on the day before the run and skip a
 * day that is already written, so any existing entry for that day counts.
 * Routines still on older instructions wrote the run's own day, and only a
 * file modified by the run counts (a signed-out harness exits 0 too).
 */
async function lastRunEntry(
  familiar: string,
  run: RoutineRun | null,
  routine: (CovenantAutomation & { revision: number }) | null,
  deps: JournalAutomationDeps,
): Promise<{ date: string; written: boolean } | null> {
  if (!run || run.status !== "succeeded") return null;
  // Refreshing a routine can change which day it reflects on. Its current
  // prompt is evidence only for runs of that exact revision.
  if (!routine || (run.familiarId && run.familiarId !== familiar)) return null;
  // The compact runs ledger omits the revision. Only the typed detail for
  // this occurrence can bind a historical run to the reviewed definition.
  const detail = run.automationRevision === undefined
    ? await readRoutineRun(routine.id, run.id, deps.readTransport).catch(() => null)
    : run;
  if (!detail || detail.automationRevision !== routine.revision ||
      detail.status !== run.status || detail.startedAt !== run.startedAt ||
      detail.occurrenceId !== run.occurrenceId || detail.sessionId !== run.sessionId ||
      (detail.familiarId && detail.familiarId !== familiar)) return null;
  const prompt = routine.prompt;
  const reflectsPreviousDay = typeof prompt === "string" && (
    prompt.includes("(journal-reflection instructions v3)") ||
    prompt.includes("(journal-reflection instructions v4)")
  );
  const started = Date.parse(run.startedAt);
  if (!Number.isFinite(started)) return null;
  // The routine runs in the machine's local zone, as does this server.
  const day = new Date(started);
  if (reflectsPreviousDay) day.setDate(day.getDate() - 1);
  const date = dateSlug(day);
  try {
    const record = await (deps.readEntry ?? readJournalEntry)(date, familiar);
    if (typeof record.exists !== "boolean") return null;
    if (!record.exists || record.source === "legacy" || (record.entry && !record.entry.reflection.trim())) return { date, written: false };
    if (reflectsPreviousDay) return { date, written: true };
    const modified = record.modified ? Date.parse(record.modified) : NaN;
    return Number.isFinite(modified) ? { date, written: modified >= started - ENTRY_SKEW_MS } : null;
  } catch {
    return null;
  }
}

async function daemonSessionLog(sessionId: string): Promise<SessionPreview[]> {
  const res = await callDaemon<SessionPreview[]>({
    path: `/api/v1/sessions/${encodeURIComponent(sessionId)}/log`,
    timeoutMs: 3_000,
  });
  if (!res.ok || !Array.isArray(res.data)) throw new Error(res.error ?? `session log HTTP ${res.status}`);
  return res.data;
}

// These are public diagnostics. An unrecognized reply keeps the card’s
// generic missing-entry guidance and its link to the original session.
const SAFE_REFLECTION_FAILURES = new Set([
  "the journal-context.sh command needed approval and did not run",
  "journal-context.sh needed approval",
  "context script needs approval",
  "permission denied",
  "command failed",
  "not signed in",
  "login expired",
  "approval required",
  "approval denied",
]);

function unstyledReply(text: string) {
  return text.replace(/\u001b\[[0-9;]*m/g, "").trim();
}

function startsReplyRecord(chunk: string) {
  const first = unstyledReply(chunk.split("\n", 1)[0]);
  if (!first || first.startsWith("exit: ")) return true;
  if (!first.startsWith("{")) return first.startsWith("failed: ") && first.endsWith("; nothing written");
  // An inner object at the start of a chunk may still be part of a larger event.
  try {
    JSON.parse(first);
    return true;
  } catch {
    return false;
  }
}

// Inspect only the terminal reply. Unexpected or malformed events stop the
// search so a previous turn cannot supply this run's reason.
function reflectionFailure(log: readonly SessionPreview[]): JournalRunFailure | null {
  for (let index = log.length - 1; index >= 0; index--) {
    const preview = log[index];
    if (preview?.level !== undefined && preview.level !== "info") return null;
    if (typeof preview?.message !== "string") return null;
    let message = preview.message;
    // The daemon previews each PTY read separately. Join a split terminal
    // line only across contiguous info chunks, never across a tool or error.
    if (preview.level === "info") {
      while (index > 0 && !startsReplyRecord(message)) {
        const previous = log[index - 1];
        if (previous?.level !== "info" || typeof previous.message !== "string" ||
            !previous.message || previous.message.endsWith("\n") || previous.message.endsWith("...") ||
            previous.message.length + message.length > 1_024) break;
        message = previous.message + message;
        index--;
      }
    }
    // A single PTY read may contain a reply and several terminal events.
    for (const raw of message.split("\n").reverse()) {
      const text = unstyledReply(raw);
      if (!text) continue;
      if (text.startsWith("exit: {")) {
        const exit = JSON.parse(text.slice("exit: ".length));
        if (exit?.exitCode !== 0) return null;
        continue;
      }
      let line = text;
      if (line.startsWith("{")) {
        const event = JSON.parse(line);
        if (event.type === "turn.completed") continue;
        if (event.type === "item.completed" && event.item?.type === "agent_message") {
          line = event.item.text;
        } else if (event.type === "result" && event.subtype === "success") {
          line = event.result;
        } else {
          return null;
        }
        if (typeof line !== "string") return null;
      }
      line = unstyledReply(line);
      if (!line.startsWith("failed: ") || !line.endsWith("; nothing written")) return null;
      const reason = line.slice("failed: ".length, -"; nothing written".length);
      if (!SAFE_REFLECTION_FAILURES.has(reason.toLowerCase())) return null;
      if (reason.toLowerCase().includes("approval")) {
        return { kind: "other", message: line, hint: "Review the approval request in the session before choosing Run now." };
      }
      return diagnoseJournalRunFailure([{ message: line }]);
    }
  }
  return null;
}

/** Why the last run failed, when it did and its log says. Never throws. */
async function lastRunFailure(run: RoutineRun | null, deps: JournalAutomationDeps, missingEntry: boolean): Promise<JournalRunFailure | null> {
  if (!run || run.status !== "failed") return null;
  if (missingEntry && run.logJson) {
    try {
      const reason = reflectionFailure([{ message: run.logJson }]);
      if (reason) return reason;
    } catch {
      // A malformed summary cannot establish why the entry is missing.
    }
  }
  if (!run.sessionId) return null;
  try {
    const log = await (deps.readSessionLog ?? daemonSessionLog)(run.sessionId);
    if (missingEntry) return reflectionFailure(log);
    return diagnoseJournalRunFailure(log);
  } catch {
    return null;
  }
}

/** GET — the familiar's routine (or null) and its latest run. */
export async function readJournalAutomation(
  familiar: unknown,
  deps: JournalAutomationDeps = {},
  watchId?: string | null,
): Promise<JournalAutomationResult> {
  if (!isJournalFamiliarId(familiar)) return invalid("invalid familiar");
  try {
    const routine = await findRoutine(familiar, deps.readTransport);
    const history = routine ? await latestRun(routine.id, deps.readTransport) : { run: null, unavailable: false };
    const entry = await lastRunEntry(familiar, history.run, routine, deps);
    // The daemon reports process status. Project the entry outcome only in
    // this response. A failed read gives no evidence that the entry is absent.
    const missingEntry = entry?.written === false;
    const lastRun = missingEntry && history.run ? { ...history.run, status: "failed" as const } : history.run;
    // A scheduled run may overtake a manual run between two polls. Keep the
    // latest card state separate and never serialize another session's log.
    let watchedRun: JournalAutomationBody["watchedRun"];
    if (watchId && routine && watchId !== lastRun?.id) {
      const watched = await readRoutineRun(routine.id, watchId, deps.readTransport).catch(() => null);
      watchedRun = null;
      if (watched && (!watched.familiarId || watched.familiarId === familiar)) {
        const watchedEntry = await lastRunEntry(familiar, watched, routine, deps);
        watchedRun = { id: watched.id, status: watchedEntry?.written === false ? "failed" : watched.status, entry: watchedEntry };
      }
    }
    const failureReason = await lastRunFailure(lastRun, deps, missingEntry);
    return {
      status: 200,
      body: {
        ok: true,
        available: true,
        routine: routine ? view(routine) : null,
        // Raw harness logs are diagnostic input, never card content.
        lastRun: lastRun ? { ...lastRun, logJson: undefined } : null,
        ...(history.unavailable ? { lastRunUnavailable: true } : {}),
        lastRunEntry: entry,
        ...(watchedRun !== undefined ? { watchedRun } : {}),
        lastRunFailure: failureReason,
        ...(routine ? { promptOutdated: !isJournalRoutinePromptCurrent(routine.prompt) } : {}),
      },
    };
  } catch (err) {
    return failure(err, true);
  }
}

/** Validate a PUT body; a string error is the 4xx message. */
export function parseJournalAutomationPut(body: unknown): JournalAutomationPut | string {
  if (!body || typeof body !== "object") return "invalid json body";
  const b = body as Record<string, unknown>;
  if (!isJournalFamiliarId(b.familiar)) return "invalid familiar";
  if (typeof b.enabled !== "boolean") return "enabled must be true or false";
  // The native scheduler runs on the hour (no BYMINUTE), so minute is
  // optional and must be 0 when sent.
  const minute = b.minute === undefined ? 0 : b.minute;
  if (b.hour !== null && !isValidRoutineTime(b.hour, minute)) {
    return "hour must be a whole hour 0–23; Coven routines run on the hour, so minute must be 0";
  }
  if (b.runtime !== undefined && b.runtime !== null && !isJournalRuntime(b.runtime)) return "runtime must be one of coven-code, codex, claude, copilot";
  const mutation = journalMutation(b.mutation, b.familiar);
  if (!mutation) return "A stable adoption key, timezone and reviewed source/revision are required.";
  const name = typeof b.familiarName === "string" ? b.familiarName.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  return {
    familiar: b.familiar,
    enabled: b.enabled,
    hour: b.hour === null ? null : (b.hour as number),
    minute: 0,
    familiarName: name || null,
    runtime: isJournalRuntime(b.runtime) ? b.runtime : null,
    mutation,
  };
}

/**
 * PUT — create or update the familiar's daily reflection. Enabling creates
 * the routine (PAUSED) when missing; disabling pauses it (PAUSED), and is a
 * no-op when none exists. The prompt is prepared once per adoption key and retained before dispatch,
 * so retries cannot change server-derived workspace inputs. The cwd is created first.
 */
export async function saveJournalAutomation(
  input: JournalAutomationPut,
  deps: JournalAutomationDeps = {},
): Promise<JournalAutomationResult> {
  const mutation = journalMutation(input.mutation, input.familiar);
  if (!mutation) return invalid("A stable adoption key, timezone and reviewed source/revision are required.");
  const existing = mutation.source?.routine ?? null;
  if (!input.enabled && !existing) {
    return { status: 200, body: { ok: true, available: true, routine: null, lastRun: null } };
  }
  if (input.hour === null && !existing?.rrule) {
    return { status: 400, body: { ok: false, available: true, error: "hour is required for a new daily reflection" } };
  }
  try {
    const journalDir = await (deps.ensureJournalDir ?? ensureFamiliarJournalDir)(input.familiar);
    // The prompt runs this script as its one command; install it first so a
    // run never names a script that isn't there.
    const contextScriptPath = await (deps.installContextScript ?? (() => installRoutineScript(JOURNAL_CONTEXT_SCRIPT)))();
    const definition = await retainedJournalDefinition(journalDir, mutation.adoptionKey, input, async () => {
      const workspaceDir = deps.workspaceDir ? await deps.workspaceDir(input.familiar).catch(() => null) : null;
      const name = input.familiarName ?? input.familiar;
      const definition: CovenantAutomationDraft = {
        id: journalRoutineId(input.familiar),
        name: existing?.name ?? `Daily reflection · ${name}`,
        status: existing?.status ?? "PAUSED",
        // A null hour keeps a schedule set elsewhere instead of overwriting it.
        rrule: input.hour === null ? existing!.rrule : journalRRule(input.hour, input.minute),
        prompt: buildJournalRoutinePrompt({
          familiarId: input.familiar,
          familiarName: name,
          journalDir,
          workspaceDir,
          boardPath: deps.boardPath === undefined ? path.join(/* turbopackIgnore: true */ caveHome(), "board.json") : deps.boardPath,
          contextScriptPath,
        }),
        // An explicit choice wins; otherwise keep whatever the routine runs on
        // (it may have been switched in Routines), and only a new one defaults.
        runtime: input.runtime ?? existing?.runtime ?? DEFAULT_JOURNAL_RUNTIME,
        timeoutMinutes: existing?.timeoutMinutes ?? JOURNAL_ROUTINE_TIMEOUT_MINUTES,
        tags: [...new Set([...(existing?.tags ?? []), JOURNAL_ROUTINE_TAG])],
        familiarId: input.familiar,
        cwd: journalDir,
        timezone: existing?.timezone ?? mutation.timezone,
        ...(existing?.model ? { model: existing.model } : {}),
      };
      return definition;
    });
    const revision = mutation.source
      ? await reviseRoutineDefinition(mutation.source, { name: definition.name, prompt: definition.prompt,
        rrule: definition.rrule, runtime: definition.runtime, cwd: definition.cwd, familiarId: definition.familiarId, tags: definition.tags },
        { expectedRevision: mutation.expectedRevision!, adoptionKey: mutation.adoptionKey }, deps.readTransport)
      : await createRoutineDraft(definition, { adoptionKey: mutation.adoptionKey }, deps.readTransport);
    if (!input.enabled && existing?.status === "ACTIVE") {
      try {
        await pauseRoutine(definition.id, { expectedRevision: revision,
          adoptionKey: `journal-pause:${createHash("sha256").update(mutation.adoptionKey).digest("hex")}` }, deps.readTransport);
      } catch (error) {
        throw Object.assign(error instanceof Error ? error : new Error("Pause unconfirmed"), { uncertain: true });
      }
    }
    const observed = await readJournalAutomation(input.familiar, deps);
    if (!observed.body.ok || !observed.body.routine) return failure({ code: "outcome_unknown" }, false);
    return observed;
  } catch (err) {
    return failure(err, false);
  }
}

/** POST { action: "run" } — run the familiar's routine now. */
export async function runJournalAutomation(
  familiar: unknown,
  deps: JournalAutomationDeps = {},
): Promise<JournalAutomationResult> {
  if (!isJournalFamiliarId(familiar)) return invalid("invalid familiar");
  let existing: CovenantAutomation | null;
  try {
    existing = await findRoutine(familiar, deps.readTransport);
  } catch (err) {
    return failure(err, true);
  }
  if (!existing) {
    return invalid("There's no daily reflection for this familiar yet. Turn it on first.", 404);
  }
  try {
    // The routine writes inside its cwd; make sure it still exists.
    await (deps.ensureJournalDir ?? ensureFamiliarJournalDir)(familiar);
    const run = await runRoutine(existing.id, deps.transport);
    if (run.error || run.status === "failed") {
      return { status: 502, body: { ok: false, available: true, run, error: run.error ?? "The run failed." } };
    }
    return { status: 200, body: { ok: true, available: true, run } };
  } catch (err) {
    return failure(err, false);
  }
}
