import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test } from "vitest";
import { HiddenUnicodeText } from "./hidden-unicode-text";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

function show(text: string, kind?: "name" | "code") {
  act(() => { renderer = create(<HiddenUnicodeText text={text} kind={kind} />); });
  return renderer.root.findAllByType("span").map((span) => span.props["data-cp"]);
}

test("a name that hides its real ending shows where the trick is, and copies unchanged", () => {
  expect(show("invoice\u202egnp.exe")).toEqual(["U+202E"]);
  const [before, hidden, after] = renderer.toJSON() as unknown as [string, { children: string[] }, string];
  expect(before + hidden.children.join("") + after).toBe("invoice\u202egnp.exe");
});

test("a name made only of a hidden character is still marked", () => {
  expect(show("\u200b")).toEqual(["U+200B"]);
});

test("ordinary and empty names are left as they are", () => {
  expect(show("résumé 👩‍💻.ts")).toEqual([]);
  expect(renderer.toJSON()).toBe("résumé 👩‍💻.ts");
  act(() => renderer.unmount());
  show("");
  expect(renderer.toJSON()).toBeNull();
});

test("a tab is marked in a file name but not in code", () => {
  expect(show("a\tb")).toEqual(["U+0009"]);
  act(() => renderer.unmount());
  expect(show("a\tb", "code")).toEqual([]);
});
