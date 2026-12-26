import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { waitFor } from "../testing/wait-for.ts";
import { FAMILIAR_WATCH_COALESCE_MS } from "./familiar-roster-watch.ts";

// The board file watch publishes `board` for writes from any process (#5858).
// It runs against a real temp Cave home with real fs.watch, never ~/.coven.
const home = mkdtempSync(path.join(tmpdir(), "cave-board-watch-"));
process.env.COVEN_CAVE_HOME = home;
const { boardSourceFile, startBoardFileWatch } = await import("./board-file-watch.ts");

test("the watched file is the board in the Cave home", () => {
  assert.equal(boardSourceFile(), path.join(home, "board.json"));
});

test("an outside write to board.json publishes one board invalidation", async () => {
  const seen: string[] = [];
  globalThis.__covenCaveEventPlanePublisher = { enabled: true, markResourceChanged: (topic) => seen.push(topic) };
  const watch = startBoardFileWatch();
  try {
    assert.deepEqual(watch.watchedDirectories(), [home]);
    const board = path.join(home, "board.json");
    // On macOS, fs.watch can miss writes made in its first moments (#7141).
    // Write until the watch is seen to work, then let that window close.
    await waitFor(() => {
      writeFileSync(board, JSON.stringify({ cards: [] }));
      return seen.length > 0;
    }, { timeoutMs: 3_000, intervalMs: 25, describe: "the watch to report a write" });
    await wait(FAMILIAR_WATCH_COALESCE_MS * 2);
    seen.length = 0;

    writeFileSync(board, JSON.stringify({ cards: [] }));
    writeFileSync(board, JSON.stringify({ cards: [] }));
    writeFileSync(path.join(home, "unrelated.json"), "{}");
    await waitFor(() => seen.length > 0, { timeoutMs: 3_000, describe: "board invalidation" });
    await wait(FAMILIAR_WATCH_COALESCE_MS);
    assert.deepEqual(seen, ["board"], "coalesced, and unrelated files ignored");
  } finally {
    watch.stop();
    delete globalThis.__covenCaveEventPlanePublisher;
    rmSync(home, { recursive: true, force: true });
  }
});
