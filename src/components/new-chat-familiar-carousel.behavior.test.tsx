import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { DEFAULT_FAMILIAR_GLYPH } from "@/lib/familiar-glyph";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import { sessionRow } from "../../tests/fixtures/session-row.ts";
import { lastChatByFamiliar, NewChatFamiliarCarousel } from "./new-chat-familiar-carousel";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("@/components/familiar-avatar", () => ({ FamiliarAvatar: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** The strip's own element: 300px wide, over cards that can take focus. */
class Strip extends EventTarget {
  clientWidth = 300;
  scrollLeft = 0;
  scrollWidth = 900;
  cards: { focus: () => void }[] = [];
  scrollBy = vi.fn();
  dataset = {};
  style = { removeProperty() {} };
  querySelectorAll() { return this.cards; }
}

let renderer: ReactTestRenderer;
let strip: Strip;
let page: { activeElement: unknown };
let lessMotion: boolean;
beforeEach(() => {
  strip = new Strip();
  page = { activeElement: null };
  lessMotion = false;
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", { matchMedia: () => ({ matches: lessMotion }) });
  vi.stubGlobal("getComputedStyle", () => ({ paddingLeft: "0px" }));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => {
  act(() => renderer?.unmount());
  vi.unstubAllGlobals();
});

const roster = (count: number): ResolvedFamiliar[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `f${index}`, display_name: `Familiar ${index}`, role: "", color: "red", glyph: DEFAULT_FAMILIAR_GLYPH, archived: false,
  }));

function show(count: number) {
  act(() => {
    renderer = create(<NewChatFamiliarCarousel familiars={roster(count)} sessions={[]} readOnly={false} onStart={() => {}} onFind={() => {}} />, {
      createNodeMock: ({ type }) => (type === "ul" ? strip : null),
    });
  });
  strip.cards = cards().map((card, index) => ({
    focus() { page.activeElement = strip.cards[index]; card.props.onFocus(); },
  }));
}
const cards = () => renderer.root.findAllByProps({ "data-fam-card": true });
const tabStops = () => cards().flatMap((card, index) => (card.props.tabIndex === 0 ? [index] : []));
const nav = (label: string) => renderer.root.findByProps({ type: "button", "aria-label": label }).props;
function press(key: string, repeat = false) {
  const preventDefault = vi.fn();
  act(() => renderer.root.findByType("ul").props.onKeyDown({ key, repeat, preventDefault }));
  return preventDefault.mock.calls.length === 1;
}

test("the last chat is the newest one, without archived chats or ones with no familiar", () => {
  const at = (day: string) => `2026-12-${day}T10:00:00.000Z`;
  const last = lastChatByFamiliar([
    sessionRow({ familiarId: "nova", updated_at: at("05") }),
    sessionRow({ familiarId: "nova", updated_at: at("09") }),
    sessionRow({ familiarId: "nova", updated_at: at("07") }),
    sessionRow({ familiarId: "nova", updated_at: at("20"), archived_at: at("21") }),
    sessionRow({ familiarId: null, updated_at: at("22") }),
    sessionRow({ familiarId: "cody", updated_at: "" }),
  ]);
  expect([...last]).toEqual([["nova", at("09")]]);
});

test("arrow keys, Home and End move the one tab stop and stop at the ends", () => {
  show(3);
  act(() => strip.cards[0].focus());
  const walk = ["ArrowLeft", "ArrowRight", "End", "ArrowRight", "ArrowLeft", "Home"].map((key) => {
    expect(press(key)).toBe(true);
    return tabStops();
  });
  expect(walk).toEqual([[0], [1], [2], [2], [1], [0]]);
  expect(page.activeElement).toBe(strip.cards[0]);
  expect(press("Tab")).toBe(false);
});

test("keys are left alone when focus is not on a card", () => {
  show(3);
  expect(press("ArrowRight")).toBe(false);
  expect(tabStops()).toEqual([0]);
});

test("a held Enter cannot press a card, but a fresh one can", () => {
  show(1);
  act(() => strip.cards[0].focus());
  expect(press("Enter", true)).toBe(true);
  expect(press("Enter")).toBe(false);
});

test("the strip keeps a tab stop when familiars leave it", () => {
  show(3);
  act(() => strip.cards[2].focus());
  act(() => renderer.update(<NewChatFamiliarCarousel familiars={roster(1)} sessions={[]} readOnly={false} onStart={() => {}} onFind={() => {}} />));
  expect(tabStops()).toEqual([0]);
});

test("the arrows show only toward more cards, and jump instead of sliding when less motion is asked for", () => {
  show(3);
  expect([nav("Scroll familiars left").hidden, nav("Scroll familiars right").hidden]).toEqual([true, false]);
  act(() => nav("Scroll familiars right").onClick());
  expect(strip.scrollBy).toHaveBeenLastCalledWith({ left: 255, behavior: "smooth" });
  strip.scrollLeft = 600;
  act(() => renderer.root.findByType("ul").props.onScroll());
  expect([nav("Scroll familiars left").hidden, nav("Scroll familiars right").hidden]).toEqual([false, true]);
  lessMotion = true;
  act(() => nav("Scroll familiars left").onClick());
  expect(strip.scrollBy).toHaveBeenLastCalledWith({ left: -255, behavior: "auto" });
});
