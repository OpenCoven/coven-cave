// @ts-nocheck
import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_JOURNAL_ROUTINE_TIME,
  buildJournalRoutinePrompt,
  formatRoutineHour,
  formatRoutineTime,
  isValidRoutineTime,
  journalRRule,
  JOURNAL_ROUTINE_PROMPT_MARKER,
  JOURNAL_ROUTINE_PROMPT_VERSION,
  JOURNAL_STAGGER_HOURS,
  journalContextCommand,
  journalRoutineId,
  parseJournalRRule,
  suggestedJournalHour,
} from "./journal-automation.ts";
import { JOURNAL_FORMAT_RULES } from "./journal-prompt.ts";
import { escapeRegExp } from "./string-literals.ts";
import { JOURNAL_CONTEXT_SCRIPT, installRoutineScript, refreshRoutineScripts } from "./server/routine-scripts.ts";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// ── Routine identity: one daily reflection routine per familiar ──────────────
assert.equal(journalRoutineId("astra"), "journal-reflection-astra");
assert.notEqual(journalRoutineId("astra"), journalRoutineId("nova"), "each familiar owns its own routine");

// ── Daily RRULE round-trip (hour-only: the native scheduler's vocabulary) ───
// The daemon refuses BYMINUTE ("rrule key `BYMINUTE` is not supported" —
// coven crates/coven-cli/src/automations/rrule.rs), so a reflection time is an
// hour and every rule this module writes must be one the daemon accepts.
assert.deepEqual(DEFAULT_JOURNAL_ROUTINE_TIME, { hour: 8, minute: 0 }, "the default reflection time is a morning hour: the routine reflects on the previous day");
assert.equal(journalRRule(21), "FREQ=DAILY;BYHOUR=21", "stored without the RRULE: prefix, like the daemon");
assert.equal(journalRRule(0, 0), "FREQ=DAILY;BYHOUR=0");
for (const h of [0, 7, 21, 23]) {
  const rule = journalRRule(h);
  assert.doesNotMatch(rule, /BYMINUTE/, "never writes a key the native scheduler refuses");
  assert.deepEqual(parseJournalRRule(rule), { hour: h, minute: 0 }, `${h}:00 round-trips`);
}
assert.throws(() => journalRRule(24), "hour 24 is not a time of day");
assert.throws(() => journalRRule(9, 30), "the scheduler cannot run at :30");
assert.throws(() => journalRRule(9.5), "fractional hours are rejected");
assert.deepEqual(parseJournalRRule("RRULE:FREQ=DAILY;BYHOUR=8"), { hour: 8, minute: 0 }, "the RRULE: prefix is tolerated");
assert.equal(parseJournalRRule("FREQ=DAILY;BYHOUR=8;BYMINUTE=15"), null, "a BYMINUTE rule is not one the daemon runs");
assert.equal(parseJournalRRule("FREQ=WEEKLY;BYHOUR=8;BYDAY=MO"), null, "a weekly rule is not a daily reflection time");
assert.equal(parseJournalRRule("FREQ=DAILY"), null, "a daily rule without an hour has no time");
assert.equal(parseJournalRRule("FREQ=DAILY;BYHOUR=8,20"), null, "several hours are not one time");
assert.equal(parseJournalRRule("FREQ=DAILY;BYHOUR=25"), null, "an out-of-range hour is rejected");
assert.equal(parseJournalRRule(""), null);
assert.equal(parseJournalRRule(null), null);

// ── Time formatting + validation ─────────────────────────────────────────────
assert.equal(formatRoutineTime({ hour: 9, minute: 0 }), "09:00");
assert.equal(typeof formatRoutineHour(21, "en-US"), "string");
assert.match(formatRoutineHour(21, "en-US"), /9\s?PM/, "the hour reads in the reader's locale");
assert.equal(isValidRoutineTime(23), true);
assert.equal(isValidRoutineTime(23, 0), true);
assert.equal(isValidRoutineTime(23, 59), false, "only on-the-hour times are schedulable");
assert.equal(isValidRoutineTime("9", 0), false, "strings are not times");

// ── Staggered morning defaults ───────────────────────────────────────────────
for (const id of ["astra", "cody", "nova", "echo", "a", "x".repeat(200)]) {
  const hour = suggestedJournalHour(id);
  assert.ok(JOURNAL_STAGGER_HOURS.includes(hour), `${id} gets a morning hour`);
  assert.equal(suggestedJournalHour(id), hour, `${id}'s suggestion is stable`);
}
assert.ok(
  new Set(["astra", "cody", "nova", "echo", "sage", "salem", "kitty", "charm", "thoth"].map(suggestedJournalHour)).size > 1,
  "a coven's familiars don't all land on the same hour",
);

// ── The routine prompt (v4): one simple command, bounded to entry files ─────
const SCRIPT = "/Users/val/.coven/cave/routine-scripts/journal-context.sh";
{
  const input = {
    familiarId: "astra",
    familiarName: "Astra",
    journalDir: "/Users/val/.coven/journal/familiars/astra/",
    workspaceDir: "/Users/val/.coven/workspaces/familiars/astra",
    boardPath: "/Users/val/.coven/cave/board.json",
    contextScriptPath: SCRIPT,
  };
  const prompt = buildJournalRoutinePrompt(input);
  const command = `${SCRIPT} astra /Users/val/.coven/journal/familiars/astra /Users/val/.coven/workspaces/familiars/astra /Users/val/.coven/cave/board.json`;
  assert.equal(journalContextCommand(input), command, "plain words, trailing slash trimmed, no quoting needed");
  assert.match(prompt, /^You are Astra, writing yesterday's entry in your own journal\./, "speaks as the familiar, about yesterday");
  const blocks = [...prompt.matchAll(/```sh\n([\s\S]*?)\n```/g)].map((m) => m[1]);
  assert.deepEqual(blocks, [command], "exactly one shell block, and it is the one command");
  for (const compound of [/\$\(/, /\$\{/, /;\s/, /\|/, /&&/, /\bfor\b/, /\bjq\b/]) {
    assert.doesNotMatch(blocks[0], compound, `the command has no ${compound} for a permission checker to refuse`);
  }
  assert.match(prompt, /`\/Users\/val\/\.coven\/journal\/familiars\/astra\/<day>\.md`/, "names the exact entry path");
  assert.match(prompt, /"HUMAN" means a person wrote it: never touch it/, "never overwrites a person's entry");
  assert.match(prompt, /prints a line starting `failed:` or exits non-zero, reply `failed: <what failed>; nothing written` and stop/, "stops on the script's own failure");
  assert.match(prompt, /Never invent activity\./, "claims must trace to the command's output");
  assert.match(prompt, /No web, no MCP tools, no subagents/);
  assert.match(prompt, /At most one backfill per run\./, "heals at most one missed day per run");
  assert.match(prompt, /A quiet day: no sessions, board cards, or workspace changes\./, "an empty day still gets a one-line entry");
  assert.match(prompt, /Never call a day with activity quiet\./);
  assert.match(prompt, /begins "Carrying forward:"/, "ends with the next concrete step");
  assert.match(prompt, /no heading, bullet list, preamble, or sign-off/, "keeps the no-heading/no-preamble rule");
  assert.ok(!prompt.includes(JOURNAL_FORMAT_RULES), "not the chat-only 'return only the reflection text' ask, which contradicts writing a file");
  assert.match(
    prompt,
    /\n---\nreflectedBy: astra\ngeneratedAt: NOW\n---\n\n<the reflection>\n/,
    "writes the canonical journal entry layout the store parses",
  );
  assert.match(prompt, /Write no other file: do not create, edit, or delete anything else/, "never touches any other file");
  assert.match(prompt, /do not commit/, "never commits");
  assert.ok(prompt.endsWith(JOURNAL_ROUTINE_PROMPT_MARKER), "carries the version marker");
  assert.equal(JOURNAL_ROUTINE_PROMPT_VERSION, 4);
  assert.match(JOURNAL_ROUTINE_PROMPT_MARKER, /instructions v4\)$/);

}
{
  const prompt = buildJournalRoutinePrompt({ familiarId: "nova", journalDir: "/j/familiars/nova", contextScriptPath: SCRIPT });
  assert.match(prompt, /^You are nova,/, "falls back to the id without a display name");
  assert.match(prompt, new RegExp(`${escapeRegExp(SCRIPT)} nova /j/familiars/nova - -\\n`), "a missing workspace and board are passed as -");
  assert.match(prompt, /reflectedBy: nova\n/, "attributes the entry to the familiar id, not the display name");
}
{
  const input = { familiarId: "o'brien", journalDir: "/j/it's", contextScriptPath: SCRIPT };
  assert.equal(journalContextCommand(input), `${SCRIPT} 'o'\\''brien' '/j/it'\\''s' - -`, "quotes are escaped for the shell");
}

// ── The embedded script: safe to embed, read-only, fails loudly ──────────────
assert.match(JOURNAL_CONTEXT_SCRIPT.content, /^#!\/bin\/sh\n/);
assert.ok(!JOURNAL_CONTEXT_SCRIPT.content.includes("${") && !JOURNAL_CONTEXT_SCRIPT.content.includes("`"), "nothing String.raw could interpolate");
assert.doesNotMatch(JOURNAL_CONTEXT_SCRIPT.content, /\b(rm|mv|cp|curl|wget|tee|touch|mkdir)\b|>\s*"?\$|>>/, "writes nothing and uses no network");

// ── The command runs, and prints what the model needs ────────────────────────
// Installs the embedded script into a scratch dir and runs the prompt's one
// command exactly as written, against a scratch journal, a fake `coven` on
// PATH, and a board file.
test("the prompt's one command runs in bash and zsh against fixtures", async (t) => {
  // jq is a documented prerequisite of the routine; report the gap, don't pass silently.
  if (spawnSync("jq", ["--version"]).status !== 0) {
    t.skip("jq is not installed");
    return;
  }
  const root = mkdtempSync(path.join(tmpdir(), "journal-prompt-"));
  try {
    const journal = path.join(root, "journal");
    const workspace = path.join(root, "workspace");
    const bin = path.join(root, "bin");
    for (const dir of [journal, workspace, bin]) mkdirSync(dir, { recursive: true });
    const script = await installRoutineScript(JOURNAL_CONTEXT_SCRIPT, path.join(root, "routine-scripts"));
    const day = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    const at = (n, hm) => `${day(n)}T${hm}:00.123Z`;
    writeFileSync(path.join(journal, `${day(2)}.md`), "---\nreflectedBy: astra\ngeneratedAt: 2026-01-01T00:00:00Z\n---\n\nTwo days ago, generated.\nfailed: to sleep early, a person's note\n");
    writeFileSync(path.join(journal, `${day(3)}.md`), "---\nreflectedBy: astra\n---\n\nWritten by a person.\n");
    writeFileSync(path.join(workspace, "notes.md"), "touched yesterday");
    const yesterdayNoon = new Date(`${day(1)}T12:00:00Z`);
    utimesSync(path.join(workspace, "notes.md"), yesterdayNoon, yesterdayNoon);
    writeFileSync(path.join(workspace, "today.md"), "touched today: after the reflected day");
    const sessions = {
      sessions: [
        { familiar_id: "astra", project_root: "/repo/a", created_at: at(1, "10:00"), title: "Fix the flaky test", status: "completed", exit_code: 0 },
        { familiar_id: "astra", project_root: "/repo/a", created_at: at(1, "11:00"), title: "Runtime filesystem boundary:\n- stuff", status: "failed", exit_code: 1 },
        { familiar_id: "astra", project_root: journal, created_at: at(1, "08:00"), title: "routine run", status: "completed" },
        { familiar_id: "nova", project_root: "/repo/b", created_at: at(1, "12:00"), title: "Not mine", status: "completed" },
        { familiar_id: "astra", project_root: "/repo/a", created_at: at(9, "12:00"), title: "Too old", status: "completed" },
      ],
    };
    writeFileSync(path.join(root, "sessions.json"), JSON.stringify(sessions));
    writeFileSync(path.join(bin, "coven"), `#!/bin/sh\ncat ${JSON.stringify(path.join(root, "sessions.json"))}\n`, { mode: 0o755 });
    const board = path.join(root, "board.json");
    writeFileSync(board, JSON.stringify({
      cards: [
        { familiarId: "astra", updatedAt: at(1, "13:00"), status: "blocked", needsHuman: true, title: "Ship the journal fix", nextStep: { summary: "Val reviews the PR" }, primaryBlockerId: "card-9" },
        { familiarId: "nova", updatedAt: at(1, "13:00"), status: "doing", title: "Not mine" },
      ],
    }));
    const input = { familiarId: "astra", journalDir: journal, workspaceDir: workspace, boardPath: board, contextScriptPath: script };
    const prompt = buildJournalRoutinePrompt(input);
    const blocks = [...prompt.matchAll(/```sh\n([\s\S]*?)\n```/g)].map((m) => m[1]);
    assert.deepEqual(blocks, [journalContextCommand(input)], "one shell step");
    const before = JSON.stringify(spawnSync("ls", ["-lAR", root], { encoding: "utf8" }).stdout);
    for (const shell of ["bash", "zsh"]) {
      if (spawnSync(shell, ["-c", "true"]).status !== 0) continue;
      const res = spawnSync(shell, ["-c", blocks[0]], { encoding: "utf8", env: { ...process.env, TZ: "UTC", PATH: `${bin}:${process.env.PATH}` } });
      assert.equal(res.status, 0, `${shell}: exits 0`);
      assert.equal(res.stderr, "", `${shell}: no errors`);
      const out = res.stdout;
      for (const heading of ["DATES", "ENTRIES", "PREV", "SESSIONS", "BOARD", "FILES"]) {
        assert.match(out, new RegExp(`^== ${escapeRegExp(heading)}$`, "m"), `${shell}: prints the ${heading} block`);
      }
      assert.match(out, new RegExp(`DATE=${day(1)} FROM=${day(4)} NOW=\\d{4}-`), `${shell}: DATE is yesterday`);
      assert.match(out, new RegExp(`${day(1)}: missing`), `${shell}: yesterday is writable`);
      assert.match(out, new RegExp(`${day(2)}: generated`), `${shell}: a generated entry is recognised`);
      assert.match(out, new RegExp(`${day(3)}: HUMAN`), `${shell}: a person's entry is recognised`);
      assert.match(out, new RegExp(`${day(4)}: missing`));
      assert.match(out, new RegExp(`PREV=.*${escapeRegExp(day(2))}\\.md\\n+   Two days ago, generated\\.`), `${shell}: the previous entry's body is shown, indented`);
      assert.doesNotMatch(out, /^failed:/m, `${shell}: an entry's own "failed:" line can't read as a script failure`);
      assert.match(out, new RegExp(`== ${day(1)}: 2 sessions, 1 failed`), `${shell}: own sessions counted, the routine's own runs excluded`);
      assert.match(out, /1x \d\d:\d\d \(untitled run\) \[failed\]/, `${shell}: boilerplate titles are labelled`);
      assert.match(out, /Fix the flaky test \[completed\]/);
      assert.doesNotMatch(out, /Not mine|Too old|routine run/, `${shell}: other familiars and old days are left out`);
      assert.match(out, new RegExp(`== ${day(1)}: 1 board cards touched`), `${shell}: board cards counted`);
      assert.match(out, /\[blocked\] NEEDS-HUMAN Ship the journal fix -> Val reviews the PR BLOCKED-BY card-9/);
      assert.match(out, /workspace\/notes\.md/, `${shell}: workspace changes listed`);
      assert.doesNotMatch(out, /today\.md/, `${shell}: today's changes wait for tomorrow's run`);
    }
    assert.equal(JSON.stringify(spawnSync("ls", ["-lAR", root], { encoding: "utf8" }).stdout), before, "the command wrote nothing");

    // A configured board or workspace that is missing says so, unlike "none configured".
    const absent = spawnSync(script, ["astra", journal, path.join(root, "gone"), path.join(root, "gone.json")], { encoding: "utf8", env: { ...process.env, TZ: "UTC", PATH: `${bin}:${process.env.PATH}` } });
    assert.equal(absent.status, 0);
    assert.match(absent.stdout, /^board not found: .*gone\.json$/m);
    assert.match(absent.stdout, /^workspace not found: .*gone$/m);
    assert.doesNotMatch(absent.stdout, /^no (board|workspace)$/m);

    // Its own errors: one `failed:` line and a non-zero exit.
    const failing = (args, env = {}) => spawnSync(script, args, { encoding: "utf8", env: { ...process.env, TZ: "UTC", PATH: `${bin}:${process.env.PATH}`, ...env } });
    for (const [args, env, reason] of [
      [["astra"], {}, /^failed: usage: /],
      [["astra", path.join(root, "absent")], {}, /^failed: journal directory not found: /],
      [["bad id", journal], {}, /^failed: invalid familiar id$/],
    ]) {
      const res = failing(args, env);
      assert.notEqual(res.status, 0);
      assert.match(res.stdout.trim().split("\n").at(-1), reason);
    }
    writeFileSync(path.join(bin, "coven"), "#!/bin/sh\nexit 3\n", { mode: 0o755 });
    const broken = failing(["astra", journal, "-", "-"]);
    assert.notEqual(broken.status, 0, "a failing session ledger fails the script");
    assert.equal(broken.stdout.trim().split("\n").at(-1), "failed: coven sessions --all --json failed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("installRoutineScript writes the script once, executable, and replaces a changed copy", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "routine-scripts-"));
  try {
    const dir = path.join(root, "routine-scripts");
    const target = await installRoutineScript(JOURNAL_CONTEXT_SCRIPT, dir);
    assert.equal(target, path.join(dir, "journal-context.sh"));
    const { readFileSync, statSync } = await import("node:fs");
    assert.equal(readFileSync(target, "utf8"), JOURNAL_CONTEXT_SCRIPT.content);
    assert.equal(statSync(target).mode & 0o777, 0o755);
    const first = statSync(target).mtimeMs;
    await installRoutineScript(JOURNAL_CONTEXT_SCRIPT, dir);
    assert.equal(statSync(target).mtimeMs, first, "an identical copy is left alone");
    writeFileSync(target, "#!/bin/sh\necho tampered\n");
    await installRoutineScript(JOURNAL_CONTEXT_SCRIPT, dir);
    assert.equal(readFileSync(target, "utf8"), JOURNAL_CONTEXT_SCRIPT.content, "a changed copy is replaced");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("concurrent installs of the same script all succeed", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "routine-scripts-"));
  try {
    const dir = path.join(root, "routine-scripts");
    const targets = await Promise.all(Array.from({ length: 8 }, () => installRoutineScript(JOURNAL_CONTEXT_SCRIPT, dir)));
    assert.deepEqual(new Set(targets), new Set([path.join(dir, "journal-context.sh")]));
    const { readFileSync, readdirSync } = await import("node:fs");
    assert.equal(readFileSync(targets[0], "utf8"), JOURNAL_CONTEXT_SCRIPT.content);
    assert.deepEqual(readdirSync(dir), ["journal-context.sh"], "no temporary file is left behind");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a path with a space is single-quoted as one word", () => {
  const command = journalContextCommand({
    familiarId: "astra",
    journalDir: "/Users/val/Library/Application Support/Cave/journal/",
    workspaceDir: "/Users/val/My Work",
    contextScriptPath: "/Users/val/.coven/cave/routine-scripts/journal-context.sh",
  });
  assert.equal(
    command,
    "/Users/val/.coven/cave/routine-scripts/journal-context.sh astra '/Users/val/Library/Application Support/Cave/journal' '/Users/val/My Work' -",
  );
});

console.log("journal-automation.test.ts: ok");

// ── Failed-run diagnosis ─────────────────────────────────────────────────────

test("diagnoseJournalRunFailure names the real reason from the session log", async () => {
  const { diagnoseJournalRunFailure } = await import("./journal-automation.ts");
  const log = (...messages) => messages.map((message) => ({ level: "info", message: `${message}\n` }));
  const cases = [
    [log("Warning: no stdin data received in 3s", "You've hit your weekly limit · resets 1am (America/Chicago)", 'exit: {"exitCode":1,"status":"failed"}'), "quota", /weekly limit/],
    [log("[Bash...]", "Error: API error: [codex] Error: HTTP request failed: error sending request for url (https://chatgpt.com/backend-api/codex/responses)", 'exit: {"exitCode":1}'), "network", /HTTP request failed/],
    [log("[WebFetch...]", "Error: API error: Maximum turn limit (10) reached", 'exit: {"exitCode":1}'), "turns", /turn limit/],
    [log("Login expired. Run `coven-code login`."), "auth", /Login expired/],
    [log("Error: something odd happened", 'exit: {"exitCode":1}'), "other", /something odd/],
  ];
  for (const [entries, kind, message] of cases) {
    const diagnosis = diagnoseJournalRunFailure(entries);
    assert.equal(diagnosis.kind, kind, `kind for ${kind}`);
    assert.match(diagnosis.message, message);
    assert.ok(!/exit:/.test(diagnosis.message), "the exit bookkeeping line is never the reason");
    assert.ok(diagnosis.hint.length > 0, "every kind carries a next step");
  }
});

test("diagnoseJournalRunFailure returns null for an empty or unreadable log", async () => {
  const { diagnoseJournalRunFailure } = await import("./journal-automation.ts");
  assert.equal(diagnoseJournalRunFailure([]), null);
  assert.equal(diagnoseJournalRunFailure(null), null);
  assert.equal(diagnoseJournalRunFailure([{ message: 'exit: {"exitCode":1}' }]), null);
});

test("refreshRoutineScripts repairs an edited or missing script, and does nothing before a routine is saved", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "routine-scripts-"));
  try {
    const dir = path.join(root, "routine-scripts");
    await refreshRoutineScripts(dir);
    assert.equal(existsSync(dir), false, "no folder appears for someone who never saved a routine");
    const target = await installRoutineScript(JOURNAL_CONTEXT_SCRIPT, dir);
    writeFileSync(target, "#!/bin/sh\necho edited\n");
    await refreshRoutineScripts(dir);
    assert.equal(readFileSync(target, "utf8"), JOURNAL_CONTEXT_SCRIPT.content, "an edited script is restored");
    rmSync(target);
    await refreshRoutineScripts(dir);
    assert.equal(readFileSync(target, "utf8"), JOURNAL_CONTEXT_SCRIPT.content, "a missing script comes back");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
