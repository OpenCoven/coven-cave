import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const source = readFileSync(
  path.join(import.meta.dirname, "code-work-scheduler.tsx"),
  "utf8",
);

test("GitHub reads poll once a minute while local familiar and session reads stay fast", () => {
  assert.match(source, /const GITHUB_POLL_MS = 60_000;/);
  assert.match(source, /const LOCAL_POLL_MS = 8_000;/);
  assert.match(source, /usePausablePoll\(\(\) => void load\(\), GITHUB_POLL_MS,/);
  assert.match(source, /usePausablePoll\(\(\) => void loadRoster\(\), LOCAL_POLL_MS,/);

  const roster = source.slice(source.indexOf("const loadRoster = useCallback"), source.indexOf("usePausablePoll(() => void load()"));
  assert.match(roster, /"\/api\/familiars"/);
  assert.doesNotMatch(roster, /\/api\/queue\//, "the fast poll never reads GitHub");
});

test("Live and Stale are judged by the age of the data, on every render", () => {
  assert.match(source, /queueReadAtMs\(queueResult\.value as \{ ageMs\?: unknown \}, Date\.now\(\)\)/, "a cached answer is not a new read");
  assert.match(source, /const status = deriveSchedulerStatus\(\{/, "a memoized status would stay Live after refreshing stops");
  assert.match(source, /pollIntervalMs: GITHUB_POLL_MS,/);
});

test("CodeWorkScheduler requests the classified familiar-workspace session view", () => {
  assert.match(
    source,
    /readJson\(\s*"\/api\/sessions\/list\?collapseFamiliarWorkspace=1&classifyFamiliarWorkspace=1",\s*signal,\s*\)/,
    "scheduler should share the classified familiar-workspace sessions cache entry",
  );
});
