import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test } from "vitest";

import { useMultiSelect } from "./use-multi-select";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type Item = { id: string; done?: boolean };
const [a, b, c]: Item[] = [{ id: "a" }, { id: "b" }, { id: "c" }];
let renderer: ReactTestRenderer | null = null;
let current: ReturnType<typeof useMultiSelect<Item>>;

function Probe({ items }: { items: Item[] }) {
  current = useMultiSelect(items, (item) => item.id);
  return null;
}

const show = (items: Item[]) => act(() => {
  const probe = createElement(Probe, { items });
  if (renderer) renderer.update(probe);
  else renderer = create(probe);
});
const picked = () => [...current.selectedIds].sort();

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

test("select all works on the shown rows and leaves hidden picks alone", () => {
  show([a, b, c]);
  act(() => current.toggle("c"));
  act(() => current.toggle("a"));
  expect(current.allSelected([a, b])).toBe(false);
  act(() => current.toggleSelectAll([a, b]));
  expect(picked()).toEqual(["a", "b", "c"]);
  expect(current.allSelected([a, b])).toBe(true);
  act(() => current.toggleSelectAll([a, b]));
  expect(picked()).toEqual(["c"]);
});

test("an empty list is never all selected", () => {
  show([a]);
  act(() => current.toggle("a"));
  expect(current.allSelected([])).toBe(false);
  act(() => current.toggleSelectAll([]));
  expect(picked()).toEqual(["a"]);
});

test("a refresh that only edits or reorders rows keeps the picks", () => {
  show([a, b, c]);
  act(() => { current.setSelectMode(true); current.toggle("b"); });
  const edited = { id: "b", done: true };
  show([c, edited, a]);
  expect(current.selectMode).toBe(true);
  expect(current.selectedFrom([c, edited, a])).toEqual([edited]);
});

test("adding or removing a row ends the selection, so nothing unseen is acted on", () => {
  for (const next of [[a], [a, b, c]]) {
    show([a, b]);
    act(() => { current.setSelectMode(true); current.toggle("a"); });
    show(next);
    expect(current.selectMode).toBe(false);
    expect(current.selectedCount).toBe(0);
  }
});

test("bulk actions get the picked rows in list order, and leaving forgets them", () => {
  show([a, b, c]);
  act(() => { current.setSelectMode(true); current.toggle("c"); current.toggle("a"); });
  expect(current.selectedFrom([a, b, c])).toEqual([a, c]);
  act(() => current.exit());
  expect(current.selectMode).toBe(false);
  expect(current.selectedFrom([a, b, c])).toEqual([]);
});
