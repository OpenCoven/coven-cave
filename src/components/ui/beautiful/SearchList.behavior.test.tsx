import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text";
import { SearchList } from "./SearchList";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => act(() => { renderer = create(<SearchList />); }));
afterEach(() => act(() => renderer.unmount()));

const field = () => renderer.root.findByProps({ "aria-label": "Search flavors" });
const type = (value: string) => act(() => field().props.onChange({ target: { value } }));
const clear = () => renderer.root.findAllByProps({ "aria-label": "Clear search" });
const results = () => renderer.root.findAllByType("button").filter((button) => !button.props["aria-label"]);

test("typing searches every command, whatever the case, beyond the five first shown", () => {
  expect(results()).toHaveLength(5);
  expect(results().map(textContent)).not.toContain("Retire low sellers");
  type("RETIRE");
  expect(results().map(textContent)).toEqual(["Retire low sellers"]);
});

test("a search with no match says so, and clearing it brings the list back", () => {
  expect(clear()).toHaveLength(0);
  type("sorbet");
  expect(textContent(renderer.toJSON())).toContain("No results found");
  act(() => clear()[0].props.onClick());
  expect(field().props.value).toBe("");
  expect(results()).toHaveLength(5);
});

test("choosing a result puts it in the field", () => {
  type("sugar");
  act(() => results()[0].props.onClick());
  expect(field().props.value).toBe("Audit sugar costs");
});
