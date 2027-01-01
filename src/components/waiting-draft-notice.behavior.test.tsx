import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../tests/fixtures/react-rendered-text.ts";
import { WaitingDraftNotice } from "./waiting-draft-notice";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

function show(names: string[], problem: string | null = null) {
  const calls = { onPickProject: vi.fn(), onAddProject: vi.fn() };
  const projects = names.map((name) => ({ id: name.toLowerCase(), name }));
  act(() => {
    renderer = create(<WaitingDraftNotice text="Plan the herb bed" familiarName="Nova" projects={projects} problem={problem} {...calls} />);
  });
  return calls;
}
const shown = () => textContent(renderer.toJSON());
const buttons = () => renderer.root.findAllByType("button");

test("each project offered is the one picked, and the words are still shown", () => {
  const calls = show(["Garden", "Site"]);
  expect(buttons().map(textContent)).toEqual(["Use Garden", "Use Site"]);
  expect(shown()).toContain("Plan the herb bed");
  act(() => buttons()[1].props.onClick());
  expect(calls.onPickProject).toHaveBeenCalledExactlyOnceWith("site");
});

test("a long list offers three and says where the rest are", () => {
  show(["Garden", "Site", "Shop"]);
  expect(shown()).not.toContain("under the composer");
  act(() => renderer.unmount());
  show(["Garden", "Site", "Shop", "Notes"]);
  expect(buttons()).toHaveLength(3);
  expect(shown()).toContain("Choose a project, here or under the composer");
});

test("with no project the one action is to add one the familiar can open", () => {
  const calls = show([]);
  expect(shown()).toContain("Add a project Nova can open");
  expect(buttons().map(textContent)).toEqual(["Add a project"]);
  act(() => buttons()[0].props.onClick());
  expect(calls.onAddProject).toHaveBeenCalledOnce();
});

test.each([[[]], [["Garden"]]])("when projects did not load, it says so and offers none of %j", (names) => {
  show(names, "Projects didn't load.");
  expect(shown()).toContain("Projects didn't load.");
  expect(shown()).toContain("Plan the herb bed");
  expect(buttons()).toHaveLength(0);
});
