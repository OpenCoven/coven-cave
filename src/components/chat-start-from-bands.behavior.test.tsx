// What a "Continue working" tile says, and what opens the rest (issue 7117).
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";

vi.mock("@/lib/icon", () => ({ Icon: ({ name }: { name: string }) => <i data-icon={name} /> }));

import { startFromGroup } from "@/lib/chat-start-from";
import { ChatStartFromBands, type StartFromBand, type StartFromTile } from "./chat-start-from-bands";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let renderer: ReactTestRenderer | null;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

const band = (tiles: StartFromTile[], extra: Partial<StartFromBand> = {}): StartFromBand => ({ meta: startFromGroup("chats", tiles.length, 12), tiles, ...extra });
const render = (bands: StartFromBand[]) => {
  act(() => { renderer = create(<ChatStartFromBands bands={bands} label="Continue working" note="" />); });
  return renderer!.root;
};
const icons = (node: ReactTestInstance) => node.findAll((n) => n.type === "i").map((n) => n.props["data-icon"]);
const byClass = (node: ReactTestInstance, name: string) => node.findAll((n) => typeof n.type === "string" && n.props.className === name);

test("a project is marked with a folder, so it doesn't read as the familiar", () => {
  const root = render([band([{ id: "a", title: "Docs pass", place: "nova", sub: "2h", onPick: vi.fn() }])]);
  const [sub] = byClass(root, "cave-sf__tile-sub");
  expect(icons(sub)).toContain("ph:folder");
  expect(textContent(byClass(sub, "cave-sf__tile-place")[0])).toBe("nova");
  expect(textContent(byClass(sub, "cave-sf__tile-sub-text")[0])).toBe("2h");
  expect(byClass(sub, "cave-sf__tile-dot")).toHaveLength(0);
});

test("a tile with only a state keeps the source's dot", () => {
  const root = render([band([{ id: "a", title: "Fix login", sub: "needs you", onPick: vi.fn() }])]);
  const [sub] = byClass(root, "cave-sf__tile-sub");
  expect(byClass(sub, "cave-sf__tile-dot")).toHaveLength(1);
  expect(icons(sub)).not.toContain("ph:folder");
});

test("every tile carries the arrow that says it opens", () => {
  const root = render([band([{ id: "a", title: "Bare", onPick: vi.fn() }])]);
  expect(byClass(root, "cave-sf__tile-go")).toHaveLength(1);
});

test("the last tile opens everything in the source", () => {
  const onOpen = vi.fn();
  const root = render([band([{ id: "a", title: "Docs pass", onPick: vi.fn() }], { viewAll: { label: "All chats", onOpen } })]);
  const all = root.find((n) => n.type === "button" && textContent(n).trim() === "All chats");
  act(() => all.props.onClick());
  expect(onOpen).toHaveBeenCalledTimes(1);
});
