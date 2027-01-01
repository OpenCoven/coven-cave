import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test } from "vitest";
import type { InboxItem, InboxMedia } from "@/lib/cave-inbox";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { InboxDailyReportRow } from "./inbox-daily-report-row";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

type Report = NonNullable<InboxMedia["report"]>;
const merged = (...times: string[]): Report["prsMerged"] =>
  times.map((mergedAt, number) => ({ repo: "o/r", number, title: "Ship it", url: "u", mergedAt }));
const group = (key: string, additions: number, deletions: number) => ({ key, label: key, additions, deletions, sessions: [] });

function show({ auto = "daily-summary:2026-07-27", stats, report }: {
  auto?: string | null; stats?: Partial<InboxMedia["stats"]>; report?: Partial<Report>;
}) {
  const at = "2026-07-27T21:00:00.000Z";
  const item: InboxItem = {
    id: "daily", kind: "daily-summary", title: "Your day", status: "fired", createdAt: at, updatedAt: at,
    recurrence: { type: "none" }, source: "system", auto,
    media: {
      kind: "summary-card", imageUrl: "", alt: "", generatedAt: at,
      stats: { reminders: 0, responses: 0, familiars: 0, sessions: 0, ...stats },
      report: report && { factsHash: "h", refreshedAt: at, ...report },
    },
  };
  act(() => { renderer = create(<InboxDailyReportRow item={item} showRead={false} />); });
  return textContent(renderer.toJSON());
}
const bars = () => renderer.root.findAll((node) => node.props["data-level"] !== undefined).map((bar) => bar.props["data-level"]);

test("the day's totals are added up across projects", () => {
  const shown = show({
    stats: { sessions: 3, prsMerged: 2 },
    report: { sessionGroups: [group("cave", 1200, 5), group("site", 34, 2)] },
  });
  expect(shown).toContain("27");
  expect(shown).toContain("2 merged3 sessions2 projects");
  expect(shown).toContain(`+${(1234).toLocaleString()}−7`);
  expect(shown).not.toContain("quiet");
});

test("one of something is not plural, and an older report still counts its merges", () => {
  const shown = show({
    stats: { sessions: 1 },
    report: { prsMerged: merged("2026-07-27T12:00:00.000Z"), sessionGroups: [group("cave", 0, 0)] },
  });
  expect(shown).toContain("1 merged1 session1 project");
  expect(shown).not.toMatch(/sessions|projects|\+0/);
});

test("the chart puts each merge in its local hour, against the busiest one", () => {
  const hour = (h: number) => new Date(2026, 6, 27, h, 30).toISOString();
  show({ report: { prsMerged: merged(hour(9), hour(9), hour(9), hour(9), hour(15), "not a time") } });
  const expected = new Array<number>(24).fill(0);
  expected[9] = 4;
  expected[15] = 1;
  expect(bars()).toEqual(expected);
});

test("a day with nothing in it says so, and draws no chart from unreadable times", () => {
  expect(show({ stats: {}, report: { prsMerged: [] } })).toContain("a quiet day");
  act(() => renderer.unmount());
  show({ report: { prsMerged: merged("not a time") } });
  expect(bars()).toEqual([]);
  act(() => renderer.unmount());
  expect(show({ stats: { sessions: 1 } })).not.toContain("quiet");
});

test.each([null, "daily-summary", "daily-summary:", "daily-summary:yesterday"])("an item marked %s shows no made-up date", (auto) => {
  expect(show({ auto })).toBe("Your dayReporta quiet day");
});
