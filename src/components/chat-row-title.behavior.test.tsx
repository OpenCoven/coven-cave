import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { ChatRowTitle } from "./chat-row-title";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

function show(props: Parameters<typeof ChatRowTitle>[0]) {
  act(() => { renderer = create(<ChatRowTitle {...props} />); });
  const [row, ...parts] = renderer.root.findAllByType("span");
  const top = parts.filter((part) => part.parent === row);
  const text = (hidden: boolean) => top.filter((part) => Boolean(part.props["aria-hidden"]) === hidden).map((part) => textContent(part));
  return { hover: row.props.title, heard: text(false).join(""), seen: text(true) };
}

test("a short title is seen whole and read out once", () => {
  const { hover, heard, seen } = show({ title: "Fix login" });
  expect(seen.join("")).toBe("Fix login");
  expect(heard).toBe("Fix login");
  expect(hover).toBe("Fix login");
});

test("a long title loses its middle on screen, but not for a screen reader", () => {
  const title = `Review the release notes ${"and every change ".repeat(4)}before Friday`;
  const { hover, heard, seen } = show({ title });
  expect(seen[0]).toMatch(/^Review the release notes.*…$/);
  expect(seen[1]).toMatch(/before Friday$/);
  expect(seen.join("").length).toBeLessThan(title.length);
  expect([hover, heard]).toEqual([title, title]);
});

test("a compact row shows the short name and still reads out the full one", () => {
  const title = "PR #12 on fix/login: Fix login";
  for (const truncate of ["end", "middle"] as const) {
    const { hover, heard, seen } = show({ title, displayTitle: "Fix login", truncate });
    expect(seen.join("")).toBe("Fix login");
    expect([hover, heard]).toEqual([title, title]);
    if (truncate === "end") act(() => renderer.unmount());
  }
});
