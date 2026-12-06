/**
 * Journal automation — a familiar's daily reflection as a native Coven
 * routine (the daemon's coven.automations.* actions). Pure helpers shared by
 * /api/journal/automation (server) and the journal day pane (client): the
 * routine id, its daily RRULE, and the self-contained instruction the
 * familiar runs on schedule.
 *
 * The routine's cwd is the familiar's own journal directory
 * (`~/.coven/journal/familiars/<id>`), so the one file it writes —
 * `<YYYY-MM-DD>.md` for the local day — sits inside its task boundary.
 *
 * The native scheduler runs routines on the hour: its RRULE vocabulary is
 * FREQ (DAILY|WEEKLY), BYHOUR and BYDAY, and it refuses BYMINUTE outright
 * ("rrule key `BYMINUTE` is not supported"). So a reflection time is an hour;
 * `minute` stays in the shapes for forward compatibility and must be 0.
 */

export const JOURNAL_ROUTINE_PREFIX = "journal-reflection-";
export const JOURNAL_ROUTINE_TAG = "journal";
export const JOURNAL_ROUTINE_TIMEOUT_MINUTES = 10;
/**
 * Default time of day for a new daily reflection (local time). Morning:
 * the routine reflects on the previous day, and late-night work means an
 * evening run would miss part of it (see buildJournalRoutinePrompt).
 */
export const DEFAULT_JOURNAL_ROUTINE_TIME = { hour: 8, minute: 0 } as const;

/** Morning hours new routines are spread across, so a coven's familiars
 *  don't all launch a harness in the same hour. */
export const JOURNAL_STAGGER_HOURS = [7, 8, 9, 10, 11] as const;

/** A stable morning hour for a familiar's first reflection time: the same
 *  familiar always gets the same suggestion, and different ones spread out. */
export function suggestedJournalHour(familiarId: string): number {
  let hash = 0;
  for (const ch of familiarId) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return JOURNAL_STAGGER_HOURS[hash % JOURNAL_STAGGER_HOURS.length];
}

export type JournalRoutineTime = { hour: number; minute: number };

/**
 * Harnesses a reflection routine can run on — the daemon's built-in adapters.
 * Coven Code is the default; the picker exists because a routine whose
 * harness is signed out still exits 0 ("Login expired"), so the run reads as
 * succeeded while nothing is written. Choosing a signed-in harness is the fix.
 */
export const JOURNAL_RUNTIMES = [
  { id: "coven-code", label: "Coven Code" },
  { id: "codex", label: "Codex" },
  { id: "claude", label: "Claude Code" },
  { id: "copilot", label: "Copilot" },
] as const;
export type JournalRuntime = (typeof JOURNAL_RUNTIMES)[number]["id"];
export const DEFAULT_JOURNAL_RUNTIME: JournalRuntime = "coven-code";

export function isJournalRuntime(value: unknown): value is JournalRuntime {
  return typeof value === "string" && JOURNAL_RUNTIMES.some((runtime) => runtime.id === value);
}

/** `journal-reflection-<familiarId>` — one routine per familiar. */
export function journalRoutineId(familiarId: string): string {
  return `${JOURNAL_ROUTINE_PREFIX}${familiarId}`;
}

/** True for a whole hour 0–23 on the hour — the only times the native
 *  scheduler can run (see the header). */
export function isValidRoutineTime(hour: unknown, minute: unknown = 0): boolean {
  return Number.isInteger(hour)
    && (hour as number) >= 0
    && (hour as number) <= 23
    && minute === 0;
}

/**
 * A daily RRULE at `hour`:00 local time, in the daemon's stored form (no
 * `RRULE:` prefix — /api/codex-automations strips it the same way).
 */
export function journalRRule(hour: number, minute = 0): string {
  if (!isValidRoutineTime(hour, minute)) throw new Error("invalid routine time");
  return `FREQ=DAILY;BYHOUR=${hour}`;
}

/**
 * Read the time of day back out of a daily RRULE (with or without the
 * `RRULE:` prefix). Null for anything that is not a single daily time —
 * a weekly rule, several hours, or a missing BYHOUR.
 */
export function parseJournalRRule(rrule: string | null | undefined): JournalRoutineTime | null {
  if (!rrule) return null;
  const body = rrule.trim().replace(/^RRULE:/i, "");
  const parts = new Map<string, string>();
  for (const part of body.split(";")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    parts.set(part.slice(0, i).trim().toUpperCase(), part.slice(i + 1).trim());
  }
  if (parts.get("FREQ")?.toUpperCase() !== "DAILY") return null;
  if (parts.has("BYMINUTE")) return null; // not a rule the native scheduler runs
  const hourRaw = parts.get("BYHOUR");
  if (!hourRaw || !/^\d{1,2}$/.test(hourRaw)) return null;
  const hour = Number(hourRaw);
  return isValidRoutineTime(hour) ? { hour, minute: 0 } : null;
}

/** `21:00` — a stable 24-hour form for logs and announcements. */
export function formatRoutineTime({ hour, minute }: JournalRoutineTime): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** The hour as the reader's locale writes it ("9 PM", "21:00"). */
export function formatRoutineHour(hour: number, locale?: string): string {
  return new Date(2000, 0, 1, hour, 0, 0).toLocaleTimeString(locale, { hour: "numeric" });
}

/**
 * Version stamp at the end of every routine prompt. The daemon stores the
 * prompt text, so a routine keeps the instructions it was saved with; bump
 * this whenever buildJournalRoutinePrompt changes meaningfully and the
 * journal pane will offer to refresh routines saved before the change.
 */
export const JOURNAL_ROUTINE_PROMPT_VERSION = 4;
export const JOURNAL_ROUTINE_PROMPT_MARKER = `(journal-reflection instructions v${JOURNAL_ROUTINE_PROMPT_VERSION})`;

/** Whether a stored routine prompt carries the current instructions. */
export function isJournalRoutinePromptCurrent(prompt: string | null | undefined): boolean {
  return typeof prompt === "string" && prompt.includes(JOURNAL_ROUTINE_PROMPT_MARKER);
}

export type JournalRoutinePromptInput = {
  familiarId: string;
  /** Display name; falls back to the id. */
  familiarName?: string | null;
  /** Absolute path of the familiar's journal directory (the routine cwd). */
  journalDir: string;
  /** Absolute path of the familiar's workspace, when known. */
  workspaceDir?: string | null;
  /** Absolute path of the Cave board (`<caveHome>/board.json`), when known. */
  boardPath?: string | null;
  /** Absolute path of the installed `journal-context.sh` (server/routine-scripts.ts). */
  contextScriptPath: string;
};

/** Single-quote a value for POSIX sh, unless it is already a plain word. */
export function shellWord(value: string): string {
  return /^[A-Za-z0-9_./@:+,=-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Days before the reflected day that a run checks for a missed entry. */
export const JOURNAL_BACKFILL_DAYS = 3;

function trimSlash(dir: string): string {
  return dir.replace(/[\\/]+$/, "") || dir;
}

/**
 * The one command a reflection run executes: the installed
 * `journal-context.sh` with plain arguments. Built in one place so a future
 * allow rule can match this exact string (no rule ships yet: neither the
 * daemon nor Cave has a per-routine permission facility; see coven#1738).
 */
export function journalContextCommand(input: JournalRoutinePromptInput): string {
  const workspace = input.workspaceDir?.trim() || "-";
  const board = input.boardPath?.trim() || "-";
  return [input.contextScriptPath, input.familiarId, trimSlash(input.journalDir), workspace, board].map(shellWord).join(" ");
}

/**
 * The instruction the familiar runs each morning. Self-contained — the
 * routine has no other context — and explicit about the files it may write,
 * the canonical entry format the journal store parses
 * (server/journal-store.ts), and when to stop instead of overwriting a
 * person's words.
 *
 * Shape (Echo's 2026-10-07 study, ~/.coven/research/familiar-journaling-2026-10-07/REPORT.md):
 * - It reflects on YESTERDAY's local date. Val's sessions run past midnight,
 *   so a same-evening run missed a third of the day; a morning run sees the
 *   whole of it exactly once.
 * - Activity comes from one fixed read-only script (dates and entries,
 *   sessions ledger, board cards, workspace files), not from whatever the
 *   model thinks to look at: a run that browsed instead wrote "a quiet day"
 *   over 37 sessions. One simple command, because a headless permission
 *   checker refused v3's compound inline shell (v4, 2026-11-27).
 * - It backfills at most one missed recent day, so a quota or network
 *   failure heals the next morning instead of leaving a hole.
 * - A day with no activity still gets a one-line entry. The daemon does not
 *   keep the routine's reply, so an absent file can't be told apart from a
 *   signed-out harness; a counted line can.
 */
export function buildJournalRoutinePrompt(input: JournalRoutinePromptInput): string {
  const name = input.familiarName?.trim() || input.familiarId;
  const dir = trimSlash(input.journalDir);
  return [
    `You are ${name}, writing yesterday's entry in your own journal. The journal exists so that Val, and you tomorrow, can pick up where you left off: what moved, what broke or is blocked, and what carries forward.`,
    "",
    "Rules:",
    "- Use only your shell and file-write tools. No web, no MCP tools, no subagents, no exploring. Run the command below exactly as given; at most one extra read before you write.",
    "- Read-only everywhere except the entry files named in step 3. Never modify, move, or delete anything you look at. Do not commit.",
    "- Never invent activity. Every claim must trace to a line printed by step 1. If it prints a line starting `failed:` or exits non-zero, reply `failed: <what failed>; nothing written` and stop.",
    "- \"(untitled run)\" and \"(resumed)\" labels are boilerplate titles: count them, don't interpret them.",
    "",
    "Step 1. Gather the facts with this one command, exactly as written (it is read-only):",
    "```sh",
    journalContextCommand(input),
    "```",
    "It prints labelled blocks:",
    "- DATES: DATE is yesterday, local time; FROM is the start of the backfill window; NOW is the time to stamp.",
    "- ENTRIES: each recent day. \"generated\" means already written: leave it alone. \"HUMAN\" means a person wrote it: never touch it. \"missing\" can be written.",
    "- PREV: your last entry before DATE, for continuity.",
    "- SESSIONS, BOARD, FILES: your sessions, the board cards you touched, and the workspace files you changed, FROM to DATE. No lines under a heading means zero of that kind. If one listed file would answer a specific question, you may read that ONE file.",
    "",
    "Step 2. Decide what to write:",
    "- DATE: write it if it is \"missing\". Skip it if it is \"generated\" or \"HUMAN\".",
    `- Backfill: of the days before DATE that are "missing" and show at least one session, card, or file, write the most recent one too. At most one backfill per run.`,
    "",
    "Step 3. Write each chosen day's entry to `" + dir + "/<day>.md`. Three to five sentences, first person, warm and concrete, prose only (no heading, bullet list, preamble, or sign-off). Cover what moved (repos, counts, cards), what broke or is blocked (failed sessions, NEEDS-HUMAN cards, blockers; if PREV already explained a blocker, one clause will do), and end with a sentence that begins \"Carrying forward:\" naming the next concrete step. Where the ledger can't tell whether something landed, say so. If the day had no sessions, cards, or files, the whole reflection is one line: \"A quiet day: no sessions, board cards, or workspace changes.\" Never call a day with activity quiet.",
    "Use exactly this layout (frontmatter, one blank line, then the reflection):",
    "",
    "---",
    `reflectedBy: ${input.familiarId}`,
    "generatedAt: NOW",
    "---",
    "",
    "<the reflection>",
    "",
    `Write no other file: do not create, edit, or delete anything else, inside or outside \`${dir}\`, and do not commit. Reply with exactly one line: \`wrote <path>\`, \`wrote <path>; backfilled <path>\`, \`left as written <path>\`, or \`failed: <reason>; nothing written\`.`,
    "",
    JOURNAL_ROUTINE_PROMPT_MARKER,
  ].join("\n");
}

// ── Failed-run diagnosis ─────────────────────────────────────────────────────

/** Why a reflection run failed, read from its session log. */
export type JournalRunFailureKind = "quota" | "auth" | "network" | "turns" | "timeout" | "other";
export type JournalRunFailure = { kind: JournalRunFailureKind; message: string; hint: string };

type SessionLogLine = { message?: unknown } | null | undefined;

const FAILURE_PATTERNS: Array<{ kind: Exclude<JournalRunFailureKind, "other">; re: RegExp }> = [
  { kind: "quota", re: /\b(weekly|daily|usage|rate|session) limit\b|hit your .*limit|quota|insufficient credits|429\b/i },
  { kind: "auth", re: /login expired|not logged in|sign(?:ed)? ?in|unauthori[sz]ed|\b401\b|authenticat/i },
  { kind: "turns", re: /(?:maximum|max) turn|turn limit|max[_ ]turns/i },
  { kind: "timeout", re: /timed out|timeout exceeded|deadline exceeded/i },
  { kind: "network", re: /request failed|error sending request|ECONN\w*|ENOTFOUND|ETIMEDOUT|network|socket hang up|\b50[234]\b/i },
];

const FAILURE_HINTS: Record<JournalRunFailureKind, string> = {
  quota: "The harness hit its usage limit. Pick another harness, or let the next scheduled run try again after the limit resets.",
  auth: "The harness is signed out. Sign it in (check with `coven doctor`), or pick another harness.",
  network: "The harness couldn't reach its provider. This is usually transient; Run now to try again.",
  turns: "The run used up its turn budget before writing the entry. Update to the latest reflection instructions, or pick another harness.",
  timeout: "The run hit the routine's time limit before writing the entry. Run now to try again.",
  other: "Open the session for the full log.",
};

/** Daemon bookkeeping and tool-progress lines that never explain a failure. */
function isNoiseLine(text: string): boolean {
  return /^exit:\s*\{/.test(text) || /^\[[A-Za-z]+\.\.\.\]$/.test(text) || /^Warning: no stdin data/i.test(text);
}

/**
 * Read a failed run's session log (`/api/v1/sessions/<id>/log` lines) and
 * name why it failed, so the journal can say "weekly limit reached" rather
 * than a bare "Failed". Null when the log says nothing usable.
 */
export function diagnoseJournalRunFailure(log: readonly SessionLogLine[] | null | undefined): JournalRunFailure | null {
  if (!Array.isArray(log)) return null;
  const lines = log
    .map((line) => (line && typeof line.message === "string" ? line.message.replace(/\u001b\[[0-9;]*m/g, "").trim() : ""))
    .filter((text) => text && !isNoiseLine(text));
  if (lines.length === 0) return null;
  // Newest first: the last meaningful line is usually the one that ended it.
  for (const text of [...lines].reverse()) {
    const match = FAILURE_PATTERNS.find((pattern) => pattern.re.test(text));
    if (match) return { kind: match.kind, message: clip(text), hint: FAILURE_HINTS[match.kind] };
  }
  return { kind: "other", message: clip(lines[lines.length - 1]), hint: FAILURE_HINTS.other };
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 240 ? `${flat.slice(0, 239)}…` : flat;
}
