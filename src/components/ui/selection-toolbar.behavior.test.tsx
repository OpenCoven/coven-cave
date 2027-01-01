import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { SelectionToolbar } from "./selection-toolbar";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const labels = () => renderer.root.findAllByType("button").map((button) => textContent(button));
const press = (label: string) => act(() => renderer.root.find((node) => node.type === "button" && textContent(node) === label).props.onClick());

test("the count is read out as it changes, and the first button turns into Clear once all are selected", () => {
  const onToggleSelectAll = vi.fn();
  const view = (count: number, allSelected: boolean) => (
    <SelectionToolbar count={count} allSelected={allSelected} selectAllLabel="Select all 12 matches" onToggleSelectAll={onToggleSelectAll} />
  );
  act(() => { renderer = create(view(0, false)); });
  press("Select all 12 matches");
  act(() => renderer.update(view(12, true)));
  expect(textContent(renderer.root.findByProps({ "aria-live": "polite" }))).toBe("12 selected");
  press("Clear");
  expect(onToggleSelectAll).toHaveBeenCalledTimes(2);
});

test("bulk actions come before Cancel, and Cancel is there only where selecting can be left", () => {
  const onCancel = vi.fn();
  const view = (cancel?: () => void) => (
    <SelectionToolbar count={1} allSelected={false} onToggleSelectAll={() => {}} onCancel={cancel}><button type="button">Delete</button></SelectionToolbar>
  );
  act(() => { renderer = create(view(onCancel)); });
  expect(labels()).toEqual(["Select all", "Delete", "Cancel"]);
  press("Cancel");
  expect(onCancel).toHaveBeenCalledOnce();
  act(() => renderer.update(view()));
  expect(labels()).toEqual(["Select all", "Delete"]);
});
