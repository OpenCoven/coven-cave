import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { MetaSection, type MetaSectionProps } from "./meta-section";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
let focused: string[] = [];
// Buttons leave their refs empty where there is no document.
beforeEach(() => vi.stubGlobal("document", new EventTarget()));
afterEach(() => {
  act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

function show(over: Partial<MetaSectionProps> = {}) {
  focused = [];
  const props: MetaSectionProps = {
    expanded: true, onToggle: vi.fn(), people: ["nova"], labels: ["bug", "odd one"], peopleSummary: "nova", labelSummary: "bug, odd one",
    pick: "", onTogglePick: vi.fn(), roster: [{ login: "nova", role: "author" }, { login: "echo", role: "assignee" }],
    labelPalette: [{ name: "bug", color: "d73a4a" }, { name: "docs", color: "" }], labelColor: (name) => (name === "bug" ? "d73a4a" : undefined),
    onTogglePerson: vi.fn(), onToggleLabel: vi.fn(), ...over,
  };
  act(() => {
    renderer = create(<MetaSection {...props} />, {
      createNodeMock: (element) => ({ focus: () => focused.push((element.props as { "aria-label"?: string })["aria-label"] ?? "") }),
    });
  });
  return props;
}
const buttons = () => renderer.root.findAllByType("button");
const button = (name: string) => buttons().find((entry) => entry.props["aria-label"] === name);
const choices = () => buttons().filter((entry) => entry.props["aria-pressed"] !== undefined);
const press = (entry: ReturnType<typeof button>) => act(() => entry?.props.onClick({}));
const dots = (entry: ReturnType<typeof button>) => entry?.findAll((node) => node.type === "span" && node.props.style !== undefined).map((node) => node.props.style);

test("removing a person or a label moves focus to its Add button, since the chip goes away", () => {
  const { onTogglePerson, onToggleLabel } = show();
  press(button("Unassign nova"));
  expect(onTogglePerson).toHaveBeenCalledWith("nova");
  press(button("Remove label odd one"));
  expect(onToggleLabel).toHaveBeenCalledWith("odd one");
  expect(focused).toEqual(["Add assignee", "Add label"]);
});

test("each Add button opens its own list and says whether it is open", () => {
  const { onTogglePick } = show({ pick: "people" });
  expect(button("Add assignee")?.props["aria-expanded"]).toBe(true);
  expect(button("Add label")?.props["aria-expanded"]).toBe(false);
  press(button("Add assignee"));
  press(button("Add label"));
  expect(vi.mocked(onTogglePick).mock.calls).toEqual([["people"], ["labels"]]);
});

test("the people list marks who is assigned and reports the one pressed", () => {
  const { onTogglePerson } = show({ pick: "people" });
  expect(choices().map((entry) => [textContent(entry), entry.props["aria-pressed"]])).toEqual([["Nnovaauthorassigned", true], ["Eechoassignee", false]]);
  press(choices()[1]);
  expect(onTogglePerson).toHaveBeenCalledWith("echo");
});

test("the label list marks what is applied, and a label without a colour gets none", () => {
  const { onToggleLabel } = show({ pick: "labels" });
  expect(choices().map((entry) => [textContent(entry), entry.props["aria-pressed"]])).toEqual([["bugapplied", true], ["docs", false]]);
  expect(choices().map(dots)).toEqual([[{ background: "#d73a4a" }], []]);
  expect([button("Remove label bug"), button("Remove label odd one")].map(dots)).toEqual([[{ background: "#d73a4a" }], []]);
  press(choices()[1]);
  expect(onToggleLabel).toHaveBeenCalledWith("docs");
});
