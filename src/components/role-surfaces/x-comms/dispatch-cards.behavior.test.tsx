import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { slotAt, type XDraft, type XMetrics, type XPostDraft } from "@/lib/x-comms-model";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { AnalyticsCard, ControlCard, TrendsCard } from "./dispatch-cards";
import { X_TRENDS } from "./fixtures";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse("2026-12-08T23:00:00Z");
let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const words = () => textContent(renderer.toJSON());
const button = (name: string) => renderer.root.findAllByType("button").find((entry) => textContent(entry).includes(name));
const pairs = () => renderer.root.findAllByType("dt").map((term, at) => [textContent(term), textContent(renderer.root.findAllByType("dd")[at])]);

test("the control card counts each stage, and points at yours only when something waits", () => {
  const onToggleWhy = vi.fn();
  const card = (pendingCount: number, whyOpen: boolean) => (
    <ControlCard open whyOpen={whyOpen} draftCount={3} pendingCount={pendingCount} scheduledCount={1} onToggle={vi.fn()} onToggleWhy={onToggleWhy} />
  );
  const stages = () => renderer.root.findAllByType("li").map((stage) => textContent(stage));
  const waiting = () => renderer.root.findAll((node) => node.type === "span" && node.props["data-hot"] === "true").map((node) => textContent(node));
  act(() => { renderer = create(card(2, false)); });
  expect(stages()).toEqual(["draftingEcho writes3", "needs youyou approve2", "scheduledyou set the slot1"]);
  expect(waiting()).toEqual(["needs you", "2"]);
  expect(words()).not.toContain("read-only until you approve");
  act(() => button("why")?.props.onClick({}));
  expect(onToggleWhy).toHaveBeenCalledOnce();
  act(() => renderer.update(card(0, true)));
  expect(waiting()).toEqual([]);
  expect(words()).toContain("read-only until you approve");
});

test("a trend opens by itself and can be noted only when a draft is chosen", () => {
  const onInsertReference = vi.fn();
  const onToggleTrend = vi.fn();
  const card = (hasSelection: boolean) => (
    <TrendsCard open openTrend={1} timingOpen={false} hasSelection={hasSelection} now={NOW} nextSlotAt={slotAt(NOW, 1, 18)}
      onToggle={vi.fn()} onToggleTrend={onToggleTrend} onToggleTiming={vi.fn()} onInsertReference={onInsertReference} />
  );
  act(() => { renderer = create(card(false)); });
  expect(words()).toContain(X_TRENDS[1].summary);
  expect(words()).not.toContain(X_TRENDS[0].summary);
  expect(button("insert as reference")).toBeUndefined();
  act(() => button(X_TRENDS[2].topic)?.props.onClick());
  expect(onToggleTrend).toHaveBeenCalledWith(2);
  act(() => renderer.update(card(true)));
  act(() => button("insert as reference")?.props.onClick());
  expect(onInsertReference.mock.calls).toEqual([["ref: Anthropic · 48K posts · peak 9–11 AM PT"]]);
});

test("the timing details name the slot that Approve will use", () => {
  act(() => {
    renderer = create(
      <TrendsCard open openTrend={null} timingOpen hasSelection now={NOW} nextSlotAt={slotAt(NOW, 1, 18)}
        onToggle={vi.fn()} onToggleTrend={vi.fn()} onToggleTiming={vi.fn()} onInsertReference={vi.fn()} />,
    );
  });
  expect(pairs()).toContainEqual(["next slot", "Tomorrow 6:10 PM PT · used by Approve"]);
});

const metrics: XMetrics = { impressions: 12_400, engagementRate: 0, likes: 0, reposts: 7, replies: 3, bookmarks: 2, profileVisits: 5, linkClicks: 1 };
const posted = (over: Partial<XPostDraft> = {}): XDraft => ({
  kind: "post", type: "post", id: "p", status: "posted", tone: "neutral", notes: "", createdAt: NOW, revisions: [], target: "", posts: [], replyPermission: "everyone",
  postedAt: NOW - 3 * 3_600_000, metrics, ...over,
});
const analytics = (lastPosted: XDraft | null) => act(() => { renderer = create(<AnalyticsCard open lastPosted={lastPosted} now={NOW} onToggle={vi.fn()} />); });

test("a post that got nothing shows zeros; numbers that are not in yet show a dash", () => {
  analytics(posted());
  expect(words()).toContain("Last post · 3h ago");
  expect(pairs().slice(0, 4)).toEqual([["impressions", "12K"], ["eng rate", "0%"], ["likes", "0"], ["reposts", "7"]]);
  act(() => renderer.unmount());
  analytics(posted({ metrics: undefined }));
  expect(words()).toContain("Last post · 3h ago");
  expect(new Set(pairs().map(([, value]) => value))).toEqual(new Set(["—"]));
  act(() => renderer.unmount());
  analytics(null);
  expect(words()).toContain("Last post · none yet");
  expect(pairs()).toHaveLength(8);
});

test("the seven days end today, and the line stays inside its frame", () => {
  analytics(null);
  const days = renderer.root.findAll((node) => node.type === "span" && node.props.className === "x-comms-spark-day");
  expect(days.map((day) => textContent(day))).toEqual(["3.2KWed", "4.1KThu", "3.8KFri", "5.6KSat", "7.9KSun", "12.4KMon", "9.1KTue"]);
  expect(words()).toContain("46.1K total");
  const points: number[][] = renderer.root.findByType("polyline").props.points.split(" ").map((point: string) => point.split(",").map(Number));
  expect(points.every(([x, y]) => x >= 0 && x <= 260 && y >= 0 && y <= 56)).toBe(true);
  expect(Math.min(...points.map(([, y]) => y))).toBe(points[5][1]);
});

test("the hours' shares of daily activity add up to one day", () => {
  act(() => {
    renderer = create(
      <TrendsCard open openTrend={null} timingOpen hasSelection={false} now={NOW} nextSlotAt={slotAt(NOW, 1, 18)}
        onToggle={vi.fn()} onToggleTrend={vi.fn()} onToggleTiming={vi.fn()} onInsertReference={vi.fn()} />,
    );
  });
  const titles = renderer.root.findAll((node) => node.type === "span" && String(node.props.title).endsWith("% of daily activity")).map((bar) => String(bar.props.title));
  const shares = titles.map((title) => Number(/(\d+)% of daily activity$/.exec(title)?.[1]));
  expect(shares).toHaveLength(24);
  // Rounding moves each of the 24 hours by half a point at most.
  expect(Math.abs(shares.reduce((sum, share) => sum + share, 0) - 100)).toBeLessThanOrEqual(12);
  expect(titles).toContain("6 PM · 9% of daily activity");
});
