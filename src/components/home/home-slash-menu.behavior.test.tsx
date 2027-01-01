import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { HomeSlashMenu } from "./home-slash-menu";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const items = [
  { key: "clear", name: "/clear" },
  { key: "model", name: "/model", desc: "Switch model", arg: "<name>" },
];

function open(activeIndex: number, preview?: string) {
  const onHover = vi.fn();
  const onPick = vi.fn();
  act(() => {
    renderer = create(
      <HomeSlashMenu listboxId="slash" ariaLabel="Slash commands" items={items} activeIndex={activeIndex}
        footer="Enter to run" onHover={onHover} onPick={onPick} preview={preview} />,
    );
  });
  return { onHover, onPick };
}
const options = () => renderer.root.findAllByProps({ role: "option" });

test("only the active row is selected, and its id is the one the text box points at", () => {
  open(1);
  expect(renderer.root.findByProps({ role: "listbox" }).props).toMatchObject({ id: "slash", "aria-label": "Slash commands" });
  expect(options().map((row) => [row.props.id, row.props["aria-selected"]])).toEqual([
    ["slash-opt-0", false],
    ["slash-opt-1", true],
  ]);
});

test("pointing at a row and pressing it report that row, without a Tab stop", () => {
  const { onHover, onPick } = open(0);
  const row = options()[1].findByType("button").props;
  row.onMouseEnter();
  row.onClick();
  expect(onHover).toHaveBeenCalledExactlyOnceWith(1);
  expect(onPick).toHaveBeenCalledExactlyOnceWith(1);
  expect(row.tabIndex).toBe(-1);
});

test("a row shows only what it has, and a preview sits beside the list", () => {
  open(0, "About this skill");
  expect(options().map((row) => textContent(row))).toEqual(["/clear", "/modelSwitch model<name>"]);
  expect(textContent(renderer.toJSON())).toContain("About this skill");
  expect(textContent(renderer.toJSON())).toContain("Enter to run");
});
