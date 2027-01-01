import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { InboxItem } from "@/lib/cave-inbox";
import { WorkspaceSurfacePreferencesProvider } from "@/lib/surface-preferences";
import { memoryStorage, testWindow } from "../../tests/fixtures/memory-storage";
import { textContent } from "../../tests/fixtures/react-rendered-text";
import { CalendarPlanningRail } from "./calendar-planning-rail";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type RailProps = Parameters<typeof CalendarPlanningRail>[0];
const WEDNESDAY = new Date(2026, 4, 6, 12);
const reminder = (title: string, date: Date): InboxItem => ({
  id: title, kind: "reminder", title, status: "pending", fireAt: date.toISOString(), recurrence: { type: "none" }, source: "user",
  createdAt: "2026-05-01T00:00:00.000Z", updatedAt: "2026-05-01T00:00:00.000Z",
});
const day = (count: number) => Array.from({ length: count }, (_, index) => reminder(`Item ${index}`, new Date(2026, 4, 6, 9, index)));

let renderer: ReactTestRenderer;
beforeEach(() => {
  const size = { addEventListener() {}, removeEventListener() {}, localStorage: memoryStorage() };
  vi.stubGlobal("window", testWindow(size));
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ fontSize: "16px" }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

function rail(over: Partial<RailProps>) {
  return (
    <WorkspaceSurfacePreferencesProvider>
      <CalendarPlanningRail
        anchor={WEDNESDAY} items={[]} deadlines={[]} runs={[]} loading={false} incomplete={false} showRuns pinned={false}
        headerRef={{ current: null }} onReveal={() => {}} onCollapse={() => {}} {...over}
      />
    </WorkspaceSurfacePreferencesProvider>
  );
}
function show(over: Partial<RailProps>, width = 245) {
  const nodes: Record<string, unknown> = {
    aside: { getBoundingClientRect: () => ({ width }), parentElement: { clientWidth: 800, dataset: {} } },
    div: { clientHeight: 260 },
  };
  act(() => { renderer = create(rail(over), { createNodeMock: ({ type }) => nodes[String(type)] ?? null }); });
}
const entries = () => renderer.root.findAllByType("li").map((entry) => entry.findByType("button").props["aria-label"] as string);
const titles = () => entries().map((label) => label.split(",")[0]);
const control = (label: string) => renderer.root.find((node) => typeof node.type === "string" && node.props["aria-label"] === label);
const turn = (label: string) => act(() => control(label).props.onClick());

test("the selected day comes first, then the week, then later, then what has passed", () => {
  const seen: string[] = [];
  show({
    items: [reminder("Yesterday", new Date(2026, 4, 5, 9)), reminder("Today", new Date(2026, 4, 6, 9))],
    deadlines: [{ id: "d", title: "Friday task", date: "2026-05-08", familiarId: null }],
    runs: [{ automationId: "r", name: "Sunday run", atIso: new Date(2026, 4, 10, 9).toISOString() }],
  });
  for (let page = 0; page < 5; page += 1) {
    for (const section of renderer.root.findAllByType("section").filter((node) => node.findAllByType("h3").length)) {
      seen.push(`${textContent(section.findByType("h3").findByType("small"))}: ${textContent(section.findAllByProps({ className: "calendar-agenda-entry__title" }))}`);
    }
    if (control("Next agenda page").props.disabled) break;
    turn("Next agenda page");
  }
  expect(seen).toEqual(["Selected day: Today", "Later this week: Friday task", "Upcoming: Sunday run", "Earlier: Yesterday"]);
});

test("a full day is split into pages that show every entry once", () => {
  show({ items: day(7) });
  expect(titles()).toEqual(["Item 0", "Item 1", "Item 2"]);
  expect(textContent(renderer.root.findByProps({ role: "status" }))).toBe("Page 1 of 3");
  expect(control("Previous agenda page").props.disabled).toBe(true);
  turn("Next agenda page");
  expect(titles()).toEqual(["Item 3", "Item 4", "Item 5"]);
  turn("Next agenda page");
  expect(titles()).toEqual(["Item 6"]);
  expect(control("Next agenda page").props.disabled).toBe(true);
  act(() => renderer.update(rail({ items: day(7), anchor: new Date(2026, 4, 7) })));
  expect(titles()).toEqual(["Item 0", "Item 1", "Item 2"]);
});

test("an all-day deadline says so and choosing an entry reveals it", () => {
  const onReveal = vi.fn();
  const deadline = { id: "d", title: "Ship", date: "2026-05-06", familiarId: null };
  show({ deadlines: [deadline], onReveal });
  expect(entries()[0]).toMatch(/^Ship, Deadline, .*, All day$/);
  act(() => renderer.root.findByType("li").findByType("button").props.onClick());
  expect(onReveal).toHaveBeenCalledWith(expect.objectContaining({ kind: "Deadline", item: deadline }));
});

test.each<[string, Partial<RailProps>]>([
  ["Loading agenda…", { loading: true }],
  ["Some sources are unavailable.", { incomplete: true }],
  ["No dated items in this scope.", {}],
])("an empty agenda says %j", (words, over) => {
  show(over);
  expect(textContent(renderer.root.findAllByType("p"))).toBe(words);
});

test("the keyboard resizes the agenda within its limits and Enter restores the default", () => {
  show({});
  const press = (key: string, shiftKey = false) => {
    act(() => control("Resize agenda").props.onKeyDown({ key, shiftKey, preventDefault() {}, stopPropagation() {} }));
    return renderer.root.findByType("aside").props.style?.["--calendar-rail-width"];
  };
  expect(press("ArrowRight")).toBe("253px");
  expect(press("ArrowLeft", true)).toBe("213px");
  expect(press("End")).toBe("360px");
  expect(press("Home")).toBe("160px");
  expect(press("a")).toBe("160px");
  expect(press("Enter")).toBeUndefined();
  act(() => renderer.unmount());
  show({}, 355);
  expect(press("ArrowRight")).toBe("360px");
});
