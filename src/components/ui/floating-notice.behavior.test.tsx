import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { FloatingNotice, splitNoticeHeadline } from "./floating-notice";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer | null = null;
afterEach(() => act(() => { renderer?.unmount(); renderer = null; }));

test("a notice is a named region with its title, detail and buttons in reading order", () => {
  act(() => {
    renderer = create(<FloatingNotice label="Waiting draft" title="You have a draft." actions={<button type="button">Use it</button>}>It is from Monday.</FloatingNotice>);
  });
  const region = renderer!.root.find((node) => node.type === "div" && node.props.role === "region");
  expect(region.props["aria-label"]).toBe("Waiting draft");
  expect(textContent(renderer!.toJSON())).toBe("You have a draft.It is from Monday.Use it");
});

test.each([
  ["Coven is not running. Start it, then try again.", "Coven is not running.", "Start it, then try again."],
  ["Which one?  Pick a project.\nThen send.", "Which one?", "Pick a project. Then send."],
  ["Coven 0.4.10 is too old for cave.yaml", "Coven 0.4.10 is too old for cave.yaml", ""],
  ["", "", ""],
])("the first sentence of %j leads and the rest follows", (text, headline, detail) => {
  expect(splitNoticeHeadline(text)).toEqual({ headline, detail });
});
