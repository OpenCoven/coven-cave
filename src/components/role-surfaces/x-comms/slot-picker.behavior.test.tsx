import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { slotAt, slotLabel } from "@/lib/x-comms-model";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { SlotPicker } from "./slot-picker";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Tuesday, 3:00 PM in the account's zone.
const NOW = Date.parse("2026-12-08T23:00:00Z");
const calls = { onPick: vi.fn<(at: number) => void>(), onCancel: vi.fn(), onUse: vi.fn() };
let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("document", Object.assign(new EventTarget(), { activeElement: null }));
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

const show = (picked: number) => act(() => { renderer = create(<SlotPicker now={NOW} picked={picked} {...calls} />); });
const hours = (day: string) => renderer.root.findByProps({ role: "radiogroup", "aria-label": day }).findAllByProps({ role: "radio" });
const press = (name: string) => act(() => renderer.root.findAllByType("button").find((entry) => (entry.props["aria-label"] ?? textContent(entry).trim()) === name)?.props.onClick({}));

test("hours that have passed today cannot be picked; later ones give the moment they stand for", () => {
  show(slotAt(NOW, 0, 18));
  expect(hours("Today").map((hour) => hour.props.disabled).lastIndexOf(true)).toBe(14);
  expect(hours("Today")[14].props.title).toContain("2 PM PT");
  expect(hours("Today")[14].props.title).toContain("passed");
  expect(hours("Tomorrow").some((hour) => hour.props.disabled)).toBe(false);
  act(() => hours("Tomorrow")[0].props.onClick());
  expect(slotLabel(NOW, calls.onPick.mock.calls[0][0])).toBe("Tomorrow 12:10 AM PT");
});

test("seven days are offered and only the picked hour of the picked day is marked", () => {
  show(slotAt(NOW, 1, 18));
  const days = renderer.root.findAllByProps({ role: "radiogroup" }).map((day) => day.props["aria-label"]);
  expect(days).toEqual(["Today", "Tomorrow", "Thu", "Fri", "Sat", "Sun", "Mon"]);
  expect(days.flatMap((day) => hours(day).flatMap((hour, at) => (hour.props["aria-checked"] ? [`${day} ${at}`] : [])))).toEqual(["Tomorrow 18"]);
  expect(textContent(renderer.toJSON())).toContain("Tomorrow 6:10 PM PT");
});

test("the reason fits the hour: a share of the day inside the band, a share of the peak outside", () => {
  show(slotAt(NOW, 1, 18));
  expect(textContent(renderer.toJSON())).toContain("inside the 5–7 PM band · 9% of daily follower activity");
  act(() => renderer.update(<SlotPicker now={NOW} picked={slotAt(NOW, 1, 1)} {...calls} />));
  expect(textContent(renderer.toJSON())).toContain("outside the band · 7% of peak activity");
});

test("weekend hours are shown as quieter than the same hour in the week", () => {
  show(slotAt(NOW, 1, 18));
  expect(hours("Fri")[18].props.title).toContain("100% of peak");
  expect(hours("Sat")[18].props.title).toContain("55% of peak");
});

test("using, cancelling and closing are told apart", () => {
  show(slotAt(NOW, 1, 18));
  press("Use this slot");
  expect([calls.onUse, calls.onCancel, calls.onPick].map((call) => call.mock.calls.length)).toEqual([1, 0, 0]);
  press("Cancel");
  press("Close");
  expect(calls.onCancel).toHaveBeenCalledTimes(2);
});
