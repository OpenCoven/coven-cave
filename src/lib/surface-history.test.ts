import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canMoveSurfaceHistory,
  moveSurfaceHistory,
  recordSurfaceHistory,
  registerSurfaceHistoryLevel,
  resetSurfaceHistoryForTest,
  subscribeSurfaceHistory,
} from "./surface-history";

// The window's own history: what tabs, sections and filters record through.
// Pages, chats and browser entries are covered in navigation-history.test.ts.

afterEach(() => resetSurfaceHistoryForTest());

/** A level that records what it was asked to restore. */
function level(id: string) {
  const applied: unknown[] = [];
  const unregister = registerSurfaceHistoryLevel({ id, apply: (v) => applied.push(v) });
  return { id, applied, unregister };
}

describe("tabs, sections and filters", () => {
  it("reports nothing movable when nothing was recorded", () => {
    expect(canMoveSurfaceHistory(-1)).toBe(false);
    expect(canMoveSurfaceHistory(1)).toBe(false);
    expect(moveSurfaceHistory(-1)).toBe(false);
  });

  it("steps back the most recent move, across levels", () => {
    // Back must undo what the person did last, not whichever level comes first.
    const tab = level("board:tab");
    const filter = level("board:filter");
    recordSurfaceHistory("board:filter", "all", "mine");
    recordSurfaceHistory("board:tab", "tasks", "queue");

    expect(moveSurfaceHistory(-1)).toBe(true);
    expect(tab.applied).toEqual(["tasks"]);
    expect(filter.applied).toEqual([]);

    expect(moveSurfaceHistory(-1)).toBe(true);
    expect(filter.applied).toEqual(["all"]);
    expect(canMoveSurfaceHistory(-1)).toBe(false);
  });

  it("retraces forward in the same order", () => {
    const tab = level("board:tab");
    recordSurfaceHistory("board:tab", "tasks", "queue");
    recordSurfaceHistory("board:tab", "queue", "archive");
    moveSurfaceHistory(-1);
    moveSurfaceHistory(-1);
    expect(tab.applied).toEqual(["queue", "tasks"]);

    moveSurfaceHistory(1);
    moveSurfaceHistory(1);
    expect(tab.applied).toEqual(["queue", "tasks", "queue", "archive"]);
    expect(canMoveSurfaceHistory(1)).toBe(false);
  });

  it("drops the forward trail when a new move is recorded", () => {
    const tab = level("board:tab");
    recordSurfaceHistory("board:tab", "tasks", "queue");
    recordSurfaceHistory("board:tab", "queue", "archive");
    moveSurfaceHistory(-1);
    recordSurfaceHistory("board:tab", "queue", "shipped");
    expect(canMoveSurfaceHistory(1)).toBe(false);
    moveSurfaceHistory(-1);
    expect(tab.applied).toEqual(["queue", "queue"]);
  });

  it("ignores a move to the value already showing", () => {
    level("board:tab");
    recordSurfaceHistory("board:tab", "tasks", "tasks");
    expect(canMoveSurfaceHistory(-1)).toBe(false);
  });

  it("keeps a remount's registration when the previous cleanup runs late", () => {
    const first = registerSurfaceHistoryLevel({ id: "board:tab", apply: () => {} });
    const applied: unknown[] = [];
    registerSurfaceHistoryLevel({ id: "board:tab", apply: (v) => applied.push(v) });
    first();
    recordSurfaceHistory("board:tab", "tasks", "queue");
    expect(moveSurfaceHistory(-1)).toBe(true);
    expect(applied).toEqual(["tasks"]);
  });

  it("collapses a burst on one level, and only on that level", () => {
    const filter = level("gh:filter");
    level("gh:tab");
    recordSurfaceHistory("gh:tab", "a", "b", 700);
    recordSurfaceHistory("gh:filter", "all", "pr", 700);
    recordSurfaceHistory("gh:filter", "pr", "issue", 700);
    recordSurfaceHistory("gh:filter", "issue", "review", 700);
    expect(moveSurfaceHistory(-1)).toBe(true);
    expect(filter.applied).toEqual(["all"]);
    expect(canMoveSurfaceHistory(-1)).toBe(true);
    expect(moveSurfaceHistory(-1)).toBe(true);
    expect(canMoveSurfaceHistory(-1)).toBe(false);
  });

  it("tells subscribers after a move, and stays quiet when nothing moved", () => {
    // The shell enables the arrows from these flags.
    level("a");
    recordSurfaceHistory("a", 1, 2);
    const listener = vi.fn();
    const stop = subscribeSurfaceHistory(listener);
    moveSurfaceHistory(-1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(moveSurfaceHistory(-1)).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    moveSurfaceHistory(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  // #7204, findings 5-8. Each of these failed against the journal it replaced.
  describe("issue 7204", () => {
    afterEach(() => vi.useRealTimers());

    const backs = () => {
      let count = 0;
      while (count < 50_000 && moveSurfaceHistory(-1)) count += 1;
      return count;
    };

    it("coalesces by elapsed milliseconds, not by number of moves", () => {
      vi.useFakeTimers({ now: 1_000 });
      const filter = level("gh:filter");
      recordSurfaceHistory("gh:filter", "all", "pr", 700);
      vi.advanceTimersByTime(1_600);
      recordSurfaceHistory("gh:filter", "pr", "issue", 700);
      vi.advanceTimersByTime(1_600);
      recordSurfaceHistory("gh:filter", "issue", "review", 700);

      expect(backs()).toBe(3);
      expect(filter.applied).toEqual(["issue", "pr", "all"]);
    });

    it("leaves nothing behind when a burst ends where it began", () => {
      level("gh:filter");
      recordSurfaceHistory("gh:filter", "all", "pr", 700);
      recordSurfaceHistory("gh:filter", "pr", "all", 700);
      expect(canMoveSurfaceHistory(-1)).toBe(false);
    });

    it("keeps at most 100 places", () => {
      level("board:tab");
      for (let i = 0; i < 20_100; i += 1) recordSurfaceHistory("board:tab", i, i + 1);
      expect(backs()).toBe(99);
    });

    it("moves on when a surface fails to restore, instead of sticking", () => {
      const applied: unknown[] = [];
      registerSurfaceHistoryLevel({ id: "good", apply: (v) => applied.push(v) });
      registerSurfaceHistoryLevel({
        id: "bad",
        apply: () => {
          throw new Error("this surface cannot restore");
        },
      });
      recordSurfaceHistory("good", 1, 2);
      recordSurfaceHistory("bad", "a", "b");
      expect(() => moveSurfaceHistory(-1)).not.toThrow();
      expect(moveSurfaceHistory(-1)).toBe(true);
      expect(applied).toEqual([1]);
    });
  });
});
