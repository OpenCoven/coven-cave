// Checked-in shell scripts that Coven routines run as ONE simple command.
//
// A headless harness refuses compound inline shell it can't verify (brace
// variables, quoted jq programs, loops): the journal routines' Step 1–3
// commands were blocked that way and the runs still exited 0 with nothing
// written (Nova's 2026-11-19 handoff, sessions fa10abe4…, 4781ff5f…). A
// routine prompt therefore names one script with plain arguments, and the
// routine's allow rule matches that exact command and nothing else.
//
// The scripts are embedded here, not shipped as loose files: the packaged
// server has no file-tracing includes (#6093), so Cave writes each one under
// its home only when the content differs, the same way coven#1738 handles
// its policy file. Each script is read-only, uses no network, prints labelled
// blocks, and on its own errors prints one `failed: <reason>` line and exits
// non-zero, so the routine can stop and say so.
//
// String.raw keeps every backslash for the shell and jq. The scripts never
// use `${` or a backtick, so the template cannot interpolate; a test checks.

import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { caveHome } from "../coven-paths.ts";

export type RoutineScript = { name: string; content: string };

/**
 * `journal-context.sh <familiar-id> <journal-dir> [<workspace-dir>|-] [<board-path>|-]`
 *
 * The facts a daily-reflection run needs, in the order the prompt reads them:
 * DATES, ENTRIES (each recent day: missing | generated | HUMAN), PREV (the
 * last entry before DATE), SESSIONS, BOARD and FILES, from FROM to DATE.
 * Session titles that are launch boilerplate are labelled, not interpreted.
 */
export const JOURNAL_CONTEXT_SCRIPT: RoutineScript = {
  name: "journal-context.sh",
  content: String.raw`#!/bin/sh
# journal-context.sh: read-only facts for a familiar's daily reflection.
# Usage: journal-context.sh <familiar-id> <journal-dir> [<workspace-dir>|-] [<board-path>|-]
# Written by Coven Cave (src/lib/server/routine-scripts.ts). Do not edit here.
set -u
LC_ALL=C; export LC_ALL

fail() { echo "failed: $*"; exit 1; }

[ $# -ge 2 ] && [ $# -le 4 ] || fail "usage: journal-context.sh <familiar-id> <journal-dir> [<workspace-dir>|-] [<board-path>|-]"
FID=$1
JD=$(printf '%s' "$2" | sed 's:/*$::')
WS=-; [ $# -ge 3 ] && WS=$3
BOARD=-; [ $# -ge 4 ] && BOARD=$4
case $FID in ''|*[!A-Za-z0-9._-]*) fail "invalid familiar id" ;; esac
[ -d "$JD" ] || fail "journal directory not found: $JD"
command -v jq >/dev/null 2>&1 || fail "jq is not installed"
command -v coven >/dev/null 2>&1 || fail "coven is not on PATH"

dayago() { date -v-"$1"d +%F 2>/dev/null || date -d "$1 days ago" +%F; }
BACK=4
DATE=$(dayago 1) || fail "date arithmetic failed"
FROM=$(dayago $BACK) || fail "date arithmetic failed"
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)

echo "== DATES"
echo "DATE=$DATE FROM=$FROM NOW=$NOW"

echo "== ENTRIES"
i=1
while [ $i -le $BACK ]; do
  d=$(dayago $i) || fail "date arithmetic failed"
  f="$JD/$d.md"
  if [ ! -f "$f" ]; then echo "$d: missing"
  elif grep -q '^generatedAt: *[^ ]' "$f"; then echo "$d: generated"
  else echo "$d: HUMAN"; fi
  i=$((i + 1))
done

echo "== PREV"
prev=$(find "$JD" -maxdepth 1 -name '????-??-??.md' 2>/dev/null | sort | awk -v d="$JD/$DATE.md" '$0<d' | tail -1)
echo "PREV=$prev"
# Indented, so a person's line starting "failed:" can't read as a script failure.
[ -n "$prev" ] && awk 'f>=2{print ($0=="" ? "" : "   " $0)} /^---$/{f++}' "$prev" | head -12

echo "== SESSIONS"
sessions=$(coven sessions --all --json) || fail "coven sessions --all --json failed"
printf '%s' "$sessions" | jq -r --arg fid "$FID" --arg jd "$JD" --arg from "$FROM" --arg to "$DATE" '[.sessions[] | select(.familiar_id==$fid and .project_root!=$jd)
 | .t=(.created_at|sub("\\.[0-9]+Z$";"Z")|fromdate) | .day=(.t|localtime|strftime("%Y-%m-%d")) | .hm=(.t|localtime|strftime("%H:%M"))
 | select(.day>=$from and .day<=$to)
 | .label=(.title//""|gsub("\n";" ")|gsub("\\s+";" ")
     | if startswith("Runtime filesystem boundary") then "(untitled run)"
       elif startswith("## Prior conversation") then "(resumed) "+sub("^## Prior conversation \\*\\*(User|Assistant):\\*\\* ";"") else . end | .[0:72])]
| group_by(.day)[] | .[0].day as $d
| "== \($d): \(length) sessions, \([.[]|select(.status=="failed" or (.exit_code//0)!=0)]|length) failed",
  (group_by(.project_root)|sort_by(-length)|.[0:6][]|"   \(length)x \(.[0].project_root)"),
  (group_by(.label)|sort_by(-length)|.[0:12][]|"   \(length)x \(.[0].hm) \(.[0].label) [\(map(.status)|unique|join("/"))]")' || fail "could not read the session ledger"

echo "== BOARD"
if [ "$BOARD" = "-" ]; then echo "no board"
elif [ -f "$BOARD" ]; then
  jq -r --arg fid "$FID" --arg from "$FROM" --arg to "$DATE" '[.cards[] | select(.familiarId==$fid) | .day=(.updatedAt|tostring|sub("\\.[0-9]+Z$";"Z")|try (fromdate|localtime|strftime("%Y-%m-%d")) catch "?") | select(.day>=$from and .day<=$to)]
| group_by(.day)[] | "== \(.[0].day): \(length) board cards touched",
  (.[0:10][]|"   [\(.status)]\(if .needsHuman then " NEEDS-HUMAN" else "" end) \(.title|.[0:70]) -> \((.nextStep.summary // .nextStep // "")|tostring|.[0:90])\(if .primaryBlockerId then " BLOCKED-BY \(.primaryBlockerId)" else "" end)")' "$BOARD" || fail "could not read the board"
else echo "board not found: $BOARD"; fi

echo "== FILES"
if [ "$WS" = "-" ]; then echo "no workspace"
elif [ ! -d "$WS" ]; then echo "workspace not found: $WS"
else
  # A failed listing must not read as "no files changed".
  files=$(find "$WS" -type f -newermt "$FROM 00:00" ! -newermt "$DATE 23:59:59" -not -path '*/.*' -not -path '*/node_modules/*' -not -path '*/avatars/*') || fail "could not list workspace files"
  [ -n "$files" ] && printf '%s\n' "$files" | head -30
fi
exit 0
`,
};

/** Where Cave keeps the scripts its routines run: `<caveHome>/routine-scripts`. */
export function routineScriptsDir(): string {
  return path.join(/* turbopackIgnore: true */ caveHome(), "routine-scripts");
}

/**
 * Write `script` into `dir` (mode 0755) unless an identical copy is already
 * there, and return its absolute path. A changed copy is replaced through a
 * temporary file and a rename, so a run never reads half a script.
 */
export async function installRoutineScript(script: RoutineScript, dir: string = routineScriptsDir()): Promise<string> {
  const target = path.join(/* turbopackIgnore: true */ dir, script.name);
  const current = await readFile(target, "utf8").catch(() => null);
  if (current !== script.content) {
    await mkdir(dir, { recursive: true });
    // Unique per call: two saves installing at once must not share a temp file.
    const temporary = `${target}.${randomUUID()}.tmp`;
    await writeFile(temporary, script.content, { mode: 0o755 });
    await rename(temporary, target);
  }
  await chmod(target, 0o755);
  return target;
}

/**
 * Run when Cave starts: put the current scripts back for routines already
 * saved. An update's fix reaches them without saving again, and a script that
 * was edited or deleted is repaired (#6583). Does nothing until a routine has
 * been saved, which is what creates `dir`.
 */
export async function refreshRoutineScripts(dir: string = routineScriptsDir()): Promise<void> {
  const saved = await stat(/* turbopackIgnore: true */ dir).then((entry) => entry.isDirectory(), () => false);
  if (saved) await installRoutineScript(JOURNAL_CONTEXT_SCRIPT, dir);
}
