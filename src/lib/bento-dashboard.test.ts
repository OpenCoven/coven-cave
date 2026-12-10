import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NO_CHAT_ATTENTION } from "./chat-attention.ts";
import {
  activityFeed,
  boardBuckets,
  carouselDay,
  carouselDayLabel,
  carouselSlides,
  carouselSummary,
  carouselTotal,
  ciCheckCounts,
  ciCheckSummary,
  ciSummary,
  feedTime,
  githubByRepo,
  heatmapCells,
  longestStreak,
  matrixLevel,
  matrixRows,
  sessionCount,
  sessionTotals,
  sparkPath,
  sparkY,
  streakPips,
  topCollaborators,
} from "./bento-dashboard.ts";
import type { Card } from "./cave-board-types.ts";
import type { InboxItem } from "./cave-inbox.ts";
import type { Familiar, SessionRow } from "./types.ts";
import type { GitHubItem } from "./github-tasks.ts";
import type { ThreadSelfReport } from "./thread-self-report.ts";

const DAY_MS = 86_400_000;
// A fixed "now" mid-day UTC — Saturday 2026-07-18T12:00Z.
const NOW = Date.parse("2026-07-18T12:00:00.000Z");

function session(over: Partial<SessionRow> = {}): SessionRow {
  return {
    id: `s-${Math.random().toString(36).slice(2)}`,
    project_root: "/tmp/coven",
    harness: "claude",
    title: "moon-phase digest",
    status: "completed",
    exit_code: 0,
    archived_at: null,
    created_at: "2026-07-18T09:00:00.000Z",
    updated_at: "2026-07-18T09:30:00.000Z",
    familiarId: "wisp",
    ...over,
    attention: over.attention ?? NO_CHAT_ATTENTION,
  };
}

function card(over: Partial<Card> = {}): Card {
  return {
    id: `c-${Math.random().toString(36).slice(2)}`,
    title: "routine scheduler rework",
    notes: "",
    status: "running",
    priority: "medium",
    familiarId: "onyx",
    sessionId: null,
    cwd: null,
    links: [],
    github: [],
    asana: [],
    labels: [],
    createdAt: "2026-07-17T08:00:00.000Z",
    updatedAt: "2026-07-18T08:00:00.000Z",
    lifecycle: "queued",
    lifecycleAt: "2026-07-17T08:00:00.000Z",
    retryCount: 0,
    maxRetries: 0,
    steps: [],
    ...over,
  };
}

function familiar(id: string, name: string, over: Partial<Familiar> = {}): Familiar {
  return { id, display_name: name, role: "helper", ...over };
}

function inboxItem(over: Partial<InboxItem> = {}): InboxItem {
  return {
    id: `i-${Math.random().toString(36).slice(2)}`,
    kind: "reminder",
    title: "approve moon-phase digest",
    status: "open",
    createdAt: "2026-07-18T07:00:00.000Z",
    updatedAt: "2026-07-18T07:00:00.000Z",
    recurrence: "none",
    source: "agent",
    familiarId: "wisp",
    ...over,
  } as InboxItem;
}

function ghItem(over: Partial<GitHubItem> = {}): GitHubItem {
  return {
    kind: "pr",
    id: `gh-${Math.random().toString(36).slice(2)}`,
    title: "routine scheduler rework",
    repo: "OpenCoven/coven-cave",
    number: 142,
    url: "https://github.com/OpenCoven/coven-cave/pull/142",
    state: "open",
    updatedAt: "2026-07-18T06:00:00.000Z",
    ...over,
  };
}

function report(familiarId: string, over: Partial<ThreadSelfReport> = {}): ThreadSelfReport {
  return {
    id: `r-${Math.random().toString(36).slice(2)}`,
    familiarId,
    sessionId: "session-1",
    reportedAt: "2026-07-01T12:00:00.000Z",
    overallConfidence: 90,
    toolReliability: { score: 80, failedTools: [], unreliableTools: [] },
    contextPressure: "adequate",
    skillsUsed: [],
    skillsNeedingClarity: [],
    skillsNeedingAccess: [],
    capabilitiesLacking: [],
    capabilitiesVital: [],
    memoryRecallScore: 70,
    fileLocatabilityScore: 60,
    persistentBlockers: [],
    ...over,
  };
}

describe("sessionTotals", () => {
  it("counts non-archived sessions, with a 30d window", () => {
    const sessions = [
      session(),
      session({ created_at: new Date(NOW - 40 * DAY_MS).toISOString() }),
      session({ archived_at: "2026-07-01T00:00:00.000Z" }),
    ];
    const { total, last30d } = sessionTotals(sessions, NOW);
    assert.equal(total, 2);
    assert.equal(last30d, 1);
  });
});

describe("longestStreak", () => {
  it("finds the longest consecutive-day run of familiar sessions", () => {
    const day = (n: number) => new Date(NOW - n * DAY_MS).toISOString();
    const sessions = [
      session({ created_at: day(0) }),
      session({ created_at: day(1) }),
      // gap at day 2
      session({ created_at: day(3) }),
      session({ created_at: day(4) }),
      session({ created_at: day(5) }),
      session({ created_at: day(5) }), // duplicate day — still one day
    ];
    assert.equal(longestStreak(sessions), 3);
  });

  it("ignores archived and familiar-less sessions", () => {
    assert.equal(
      longestStreak([
        session({ archived_at: "2026-07-01T00:00:00.000Z" }),
        session({ familiarId: null }),
      ]),
      0,
    );
  });
});

describe("streakPips", () => {
  it("fills pips proportionally to the personal best", () => {
    assert.equal(streakPips(2, 5), 2);
    assert.equal(streakPips(5, 5), 5);
    assert.equal(streakPips(9, 5), 5); // capped
    assert.equal(streakPips(0, 5), 0);
    assert.equal(streakPips(3, 0), 0); // fresh coven: no fake progress
  });
});

describe("heatmapCells", () => {
  it("starts an empty coven at an exact trailing 90-day window", () => {
    const { cells, windowDays } = heatmapCells([], NOW);
    assert.equal(windowDays, 90);
    assert.equal(cells.filter((cell) => !cell.outside).length, 90);
    // NOW is a Saturday (UTC) — the last cell of the last column is today.
    const last = cells[cells.length - 1];
    assert.equal(last.date, "2026-07-18");
    assert.equal(last.future, false);
  });

  it("marks trailing cells after today as future on a mid-week now", () => {
    const wednesday = Date.parse("2026-07-15T12:00:00.000Z");
    const { cells } = heatmapCells([], wednesday);
    const lastCol = cells.slice(-7);
    assert.deepEqual(lastCol.map((c) => c.future), [false, false, false, false, true, true, true]);
  });

  it("buckets counts into levels 0/1/2/3/4", () => {
    const mk = (n: number) => Array.from({ length: n }, () => session({ created_at: "2026-07-18T01:00:00.000Z" }));
    const levelOfToday = (n: number) => {
      const { cells } = heatmapCells(mk(n), NOW);
      return cells[cells.length - 1].level;
    };
    assert.equal(levelOfToday(0), 0);
    assert.equal(levelOfToday(1), 1);
    assert.equal(levelOfToday(3), 2);
    assert.equal(levelOfToday(6), 3);
    assert.equal(levelOfToday(7), 4);
  });

  it("expands the activity grid from 90 to 180 to 365 days as history matures", () => {
    const at = (days: number) => session({ created_at: new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString() });
    assert.equal(heatmapCells([at(89)], NOW).windowDays, 90);
    assert.equal(heatmapCells([at(90)], NOW).windowDays, 180);
    assert.equal(heatmapCells([at(179)], NOW).windowDays, 180);
    assert.equal(heatmapCells([at(180)], NOW).windowDays, 365);
  });

  it("derives month labels for the selected adaptive window", () => {
    const old = session({ created_at: new Date(NOW - 180 * 24 * 60 * 60 * 1000).toISOString() });
    const { monthLabels } = heatmapCells([old], NOW);
    assert.equal(monthLabels[0], "jul");
    assert.equal(monthLabels[monthLabels.length - 1], "jul");
    assert.ok(monthLabels.length >= 12 && monthLabels.length <= 14);
  });

  it("ignores archived sessions", () => {
    const { cells } = heatmapCells(
      [session({ created_at: "2026-07-18T01:00:00.000Z", archived_at: "2026-07-18T02:00:00.000Z" })],
      NOW,
    );
    assert.equal(cells[cells.length - 1].count, 0);
  });
});

describe("activityFeed", () => {
  const familiars = [familiar("wisp", "wisp"), familiar("onyx", "onyx")];

  it("merges sessions, cards, github and fired inbox items, newest first", () => {
    const rows = activityFeed({
      sessions: [session({ id: "s1", updated_at: "2026-07-18T09:30:00.000Z" })],
      cards: [card({ id: "c1", updatedAt: "2026-07-18T08:00:00.000Z", status: "done" })],
      github: [ghItem({ id: "g1", updatedAt: "2026-07-18T06:00:00.000Z" })],
      inbox: [inboxItem({ id: "i1", firedAt: "2026-07-18T10:00:00.000Z", sessionId: "s1" })],
      familiars,
    });
    assert.deepEqual(rows.map((r) => r.id), ["inbox:i1", "session:s1", "card:c1", "gh:g1"]);
    assert.equal(rows[0].href, "/#chat-s1");
    assert.equal(rows[1].text, "wisp finished · moon-phase digest");
    assert.equal(rows[2].text, "onyx · routine scheduler rework → done");
    assert.ok(rows[3].text.includes("coven-cave #142"));
  });

  it("skips archived sessions and unfired inbox items, and caps", () => {
    const rows = activityFeed({
      sessions: [session({ archived_at: "2026-07-01T00:00:00.000Z" })],
      cards: [],
      github: [],
      inbox: [inboxItem({ firedAt: null })],
      familiars,
      cap: 5,
    });
    assert.equal(rows.length, 0);
  });

  it("labels running sessions and falls back to the harness name", () => {
    const rows = activityFeed({
      sessions: [session({ status: "running", familiarId: null, harness: "codex" })],
      cards: [],
      github: [],
      inbox: [],
      familiars,
    });
    assert.equal(rows[0].text, "codex is running · moon-phase digest");
  });
});

describe("feedTime", () => {
  it("shows HH:MM for today and a short date for older rows", () => {
    assert.match(feedTime(new Date(NOW - 60_000).toISOString(), NOW), /^\d{2}:\d{2}$/);
    assert.match(feedTime(new Date(NOW - 9 * DAY_MS).toISOString(), NOW), /^[a-z]{3} \d{1,2}$/);
    assert.equal(feedTime("nonsense", NOW), "");
  });
});

describe("boardBuckets", () => {
  const familiars = [familiar("wisp", "wisp"), familiar("onyx", "onyx")];

  it("leads needs-you with inbox asks, then review/blocked cards", () => {
    const { needsYou, inFlight, done } = boardBuckets({
      cards: [
        card({ id: "c-run", status: "running" }),
        card({ id: "c-rev", status: "review", familiarId: "wisp" }),
        card({ id: "c-blk", status: "blocked" }),
        card({ id: "c-done", status: "done" }),
      ],
      needsAttention: [inboxItem({ id: "i1" })],
      familiars,
    });
    assert.equal(needsYou[0].id, "inbox:i1");
    assert.equal(needsYou[0].sub, "wisp · reminder");
    assert.deepEqual(needsYou.slice(1).map((e) => e.id).sort(), ["card:c-blk", "card:c-rev"]);
    assert.deepEqual(inFlight.map((e) => e.id), ["card:c-run"]);
    assert.equal(inFlight[0].sub, "onyx · running");
    assert.deepEqual(done.map((e) => e.id), ["card:c-done"]);
    assert.equal(done[0].href, "/#card-c-done");
  });

  it("caps done to the freshest wins", () => {
    const mk = (id: string, at: string) => card({ id, status: "done", updatedAt: at });
    const { done } = boardBuckets({
      cards: [
        mk("old", "2026-07-10T00:00:00.000Z"),
        mk("newer", "2026-07-17T00:00:00.000Z"),
        mk("newest", "2026-07-18T00:00:00.000Z"),
      ],
      needsAttention: [],
      familiars,
      doneCap: 2,
    });
    assert.deepEqual(done.map((e) => e.id), ["card:newest", "card:newer"]);
  });
});

describe("carouselSlides", () => {
  it("puts the all-familiars aggregate first, then top familiars by 14d volume", () => {
    const day = (n: number) => new Date(NOW - n * DAY_MS).toISOString();
    const sessions = [
      session({ familiarId: "busy", created_at: day(0) }),
      session({ familiarId: "busy", created_at: day(1) }),
      session({ familiarId: "busy", created_at: day(2) }),
      session({ familiarId: "quiet", created_at: day(0) }),
    ];
    const familiars = [familiar("quiet", "quiet"), familiar("busy", "busy"), familiar("idle", "idle")];
    const { slides, max } = carouselSlides(sessions, familiars, NOW, 2);
    assert.deepEqual(slides.map((s) => s.name), ["all familiars", "busy", "quiet"]);
    assert.equal(slides[0].familiarId, null);
    assert.equal(slides[0].weekTotal, 4);
    assert.equal(slides[1].weekTotal, 3);
    assert.equal(max, Math.max(...slides[0].series));
    assert.equal(slides[0].series.length, 14);
  });

  it("computes the week-over-week delta", () => {
    const day = (n: number) => new Date(NOW - n * DAY_MS).toISOString();
    const sessions = [
      session({ familiarId: "f", created_at: day(0) }),
      session({ familiarId: "f", created_at: day(1) }),
      session({ familiarId: "f", created_at: day(10) }),
    ];
    const { slides } = carouselSlides(sessions, [familiar("f", "f")], NOW, 4);
    assert.equal(slides[1].weekTotal, 2);
    assert.equal(slides[1].weekDelta, 1); // 2 this week vs 1 last week
  });

  it("survives an empty coven", () => {
    const { slides, max } = carouselSlides([], [], NOW);
    assert.equal(slides.length, 1);
    assert.equal(max, 1);
  });
});

describe("sparkPath / sparkY / carouselDayLabel", () => {
  it("builds a line and a closed area on the 240×56 viewBox", () => {
    const flat = Array.from({ length: 14 }, () => 2);
    const { line, area } = sparkPath(flat, 4);
    assert.match(line, /^M0\.0 /);
    assert.ok(line.includes("L240.0 "));
    assert.ok(area.endsWith("L240 56 L0 56 Z"));
  });

  it("never divides by zero", () => {
    const { line } = sparkPath([0, 0], 0);
    assert.ok(!line.includes("NaN"));
    assert.ok(!Number.isNaN(sparkY(0, 0)));
  });

  it("labels hover points with month, day and count", () => {
    assert.equal(carouselDayLabel(13, NOW, 3), "jul 18 · 3 sessions");
    assert.equal(carouselDayLabel(12, NOW, 1), "jul 17 · 1 session");
  });
});

describe("carousel chart text", () => {
  const slide = (series: number[], name = "wisp") => {
    const weekTotal = series.slice(7).reduce((sum, value) => sum + value, 0);
    const previous = series.slice(0, 7).reduce((sum, value) => sum + value, 0);
    return { familiarId: "wisp", name, series, weekTotal, weekDelta: weekTotal - previous };
  };

  it("names a point's day without Intl, so every engine prints the same month", () => {
    assert.equal(carouselDay(13, NOW), "jul 18");
    assert.equal(carouselDay(0, NOW), "jul 5");
    assert.equal(carouselDayLabel(13, NOW, 3), `${carouselDay(13, NOW)} · ${sessionCount(3)}`);
  });

  it("counts sessions with the right noun", () => {
    assert.equal(sessionCount(0), "0 sessions");
    assert.equal(sessionCount(1), "1 session");
    assert.equal(sessionCount(12), "12 sessions");
  });

  it("totals a slide's window, so an all-zero slide is known to have nothing to plot", () => {
    assert.equal(carouselTotal(slide(Array.from({ length: 14 }, () => 0))), 0);
    assert.equal(carouselTotal(slide([0, 1, 0, 0, 2, 0, 0, 0, 0, 3, 0, 0, 0, 1])), 7);
  });

  it("summarizes a slide: whose it is, the span, the week against the last, the busiest day", () => {
    const up = slide([0, 1, 0, 0, 2, 0, 0, 0, 0, 3, 0, 0, 0, 1]);
    assert.equal(
      carouselSummary(up, NOW),
      "Sessions per day for wisp, jul 5 to jul 18. 4 sessions in the last 7 days, 1 more than the week before. Busiest day jul 14 with 3 sessions.",
    );
    const down = slide([2, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1], "all familiars");
    assert.equal(
      carouselSummary(down, NOW),
      "Sessions per day for all familiars, jul 5 to jul 18. 1 session in the last 7 days, 3 fewer than the week before. Busiest day jul 6 with 2 sessions.",
    );
  });

  it("names the most recent day when the peak repeats, and says when the weeks match", () => {
    const level = slide([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    assert.equal(
      carouselSummary(level, NOW),
      "Sessions per day for wisp, jul 5 to jul 18. 1 session in the last 7 days, the same as the week before. Busiest day jul 18 with 1 session.",
    );
  });

  it("claims no busiest day when there were no sessions", () => {
    const quiet = slide(Array.from({ length: 14 }, () => 0));
    assert.equal(
      carouselSummary(quiet, NOW),
      "Sessions per day for wisp, jul 5 to jul 18. 0 sessions in the last 7 days, the same as the week before.",
    );
  });
});

describe("matrix", () => {
  it("buckets values on the design ramp", () => {
    assert.equal(matrixLevel(90), 4);
    assert.equal(matrixLevel(88), 4);
    assert.equal(matrixLevel(80), 3);
    assert.equal(matrixLevel(70), 2);
    assert.equal(matrixLevel(50), 1);
  });

  it("derives four cells per familiar from thread self-reports", () => {
    const reports = new Map([["onyx", [report("onyx")]]]);
    const [row] = matrixRows([{ id: "onyx", name: "onyx" }], reports);
    assert.equal(row.cells.length, 4);
    assert.deepEqual(row.cells.map((c) => c.value), [90, 80, 70, 60]);
    assert.deepEqual(row.cells.map((c) => c.level), [4, 3, 2, 1]);
    assert.equal(row.cells[0].title, "onyx · conf 90%");
  });

  it("renders unmeasured familiars as level 0, not fake lows", () => {
    const [row] = matrixRows([{ id: "new", name: "new" }], new Map());
    assert.ok(row.cells.every((c) => c.level === 0 && c.value === null));
    assert.ok(row.cells[0].title.includes("no reports yet"));
  });
});

describe("githubByRepo / ciSummary", () => {
  it("groups by repo, freshest first, lowercased", () => {
    const groups = githubByRepo([
      ghItem({ id: "a", repo: "OpenCoven/coven-cave", updatedAt: "2026-07-18T06:00:00.000Z" }),
      ghItem({ id: "b", repo: "OpenCoven/other", updatedAt: "2026-07-18T07:00:00.000Z" }),
      ghItem({ id: "c", repo: "OpenCoven/coven-cave", updatedAt: "2026-07-18T05:00:00.000Z" }),
    ]);
    assert.deepEqual(groups.map((g) => g.repo), ["opencoven/other", "opencoven/coven-cave"]);
    assert.deepEqual(groups[1].items.map((i) => i.id), ["a", "c"]);
  });

  it("rolls up CI: failing > pending > passing > null", () => {
    assert.equal(ciSummary([ghItem({ checkStatus: "passing" }), ghItem({ checkStatus: "failing" })]), "failing");
    assert.equal(ciSummary([ghItem({ checkStatus: "passing" }), ghItem({ checkStatus: "pending" })]), "pending");
    assert.equal(ciSummary([ghItem({ checkStatus: "passing" })]), "passing");
    assert.equal(ciSummary([ghItem({})]), null);
  });
});

describe("ciCheckCounts / ciCheckSummary", () => {
  const items = [
    ghItem({ checkStatus: "passing" }),
    ghItem({ checkStatus: "passing" }),
    ghItem({ checkStatus: "pending" }),
    ghItem({ checkStatus: "failing" }),
    ghItem({ kind: "review_request", checkStatus: "passing" }),
    ghItem({}),
    ghItem({ kind: "review_request", checkStatus: null }),
    ghItem({ kind: "issue" }),
    ghItem({ kind: "notification" }),
  ];

  it("counts pull requests by check state and keeps unreported ones apart", () => {
    assert.deepEqual(ciCheckCounts(items), { passing: 3, pending: 1, failing: 1, reported: 5, unreported: 2 });
  });

  it("never counts an issue or a notification: they have no checks", () => {
    assert.deepEqual(ciCheckCounts([ghItem({ kind: "issue" }), ghItem({ kind: "notification" })]), {
      passing: 0, pending: 0, failing: 0, reported: 0, unreported: 0,
    });
  });

  it("agrees with the rollup word: any failing count means failing", () => {
    const counts = ciCheckCounts(items);
    assert.equal(ciSummary(items), "failing");
    assert.ok(counts.failing > 0);
    assert.equal(ciSummary([ghItem({})]), null);
    assert.equal(ciCheckCounts([ghItem({})]).reported, 0);
  });

  it("writes the split as one sentence", () => {
    assert.equal(
      ciCheckSummary(ciCheckCounts(items), true),
      "Checks on 5 pull requests: 3 passing, 1 pending, 1 failing. 2 more report no checks.",
    );
    assert.equal(
      ciCheckSummary({ passing: 1, pending: 0, failing: 0, reported: 1, unreported: 1 }, true),
      "Checks on 1 pull request: 1 passing, 0 pending, 0 failing. 1 more reports no checks.",
    );
  });

  it("says a partial read is a lower bound", () => {
    assert.equal(
      ciCheckSummary({ passing: 2, pending: 0, failing: 0, reported: 2, unreported: 0 }, false),
      "Checks on at least 2 pull requests: 2 passing, 0 pending, 0 failing.",
    );
  });
});

describe("topCollaborators", () => {
  it("ranks familiars by session volume and caps", () => {
    const fams = [familiar("a", "a"), familiar("b", "b"), familiar("c", "c")];
    const totals = new Map([["a", 3], ["b", 9], ["c", 5]]);
    assert.deepEqual(topCollaborators(fams, totals, 2).map((f) => f.id), ["b", "c"]);
  });
});
