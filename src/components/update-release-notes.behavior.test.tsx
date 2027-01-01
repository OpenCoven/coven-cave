import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { UpdateReleaseNotes } from "./update-release-notes";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

function show(notes?: string) {
  act(() => { renderer = create(<UpdateReleaseNotes notes={notes} />); });
}

test.each([undefined, "", " \n\t "])("an update with no notes (%j) shows no empty panel", (notes) => {
  show(notes);
  expect(renderer.toJSON()).toBeNull();
});

test("notes that are not text are left out", () => {
  // @ts-expect-error the release feed is JSON, so the field can hold anything
  show({ body: "hi" });
  expect(renderer.toJSON()).toBeNull();
});

test("the line count ignores blank lines at the end", () => {
  show("Fixed chat\n\n");
  expect(textContent(renderer.root.findByType("button"))).toContain("1 line");
  expect(textContent(renderer.root.findByType("button"))).not.toContain("lines");
  act(() => renderer.update(<UpdateReleaseNotes notes={"Fixed chat\nFaster start\n"} />));
  expect(textContent(renderer.root.findByType("button"))).toContain("2 lines");
});

test("markup in the notes is shown as plain text", () => {
  const notes = "<img src=x onerror=alert(1)> **bold**";
  show(notes);
  const region = renderer.root.findByProps({ role: "region", "aria-label": "Release notes" });
  expect(region.children).toEqual([notes]);
  expect(region.props.dangerouslySetInnerHTML).toBeUndefined();
});
