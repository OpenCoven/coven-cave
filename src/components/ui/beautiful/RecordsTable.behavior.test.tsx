import { Checkbox } from "@opencoven/ui/components/ui/checkbox";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, test } from "vitest";
import { textContent } from "../../../../tests/fixtures/react-rendered-text.ts";
import { RecordsTable } from "./RecordsTable";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
beforeEach(() => act(() => { renderer = create(<RecordsTable />); }));
afterEach(() => act(() => renderer.unmount()));

const rows = () => renderer.root.findByType("tbody").findAllByType("tr");
const column = (index: number) => rows().map((row) => textContent(row.findAllByType("td")[index]));
const sortBy = (label: string) => act(() =>
  renderer.root.findByType("thead").findAll((node) => node.type === "button" && textContent(node) === label)[0].props.onClick());
const box = (label: string) => renderer.root.findAllByType(Checkbox).find((node) => node.props["aria-label"] === label)!;
const toggle = (label: string) => act(() => box(label).props.onCheckedChange());

test("sorting by strength goes from no contact to very strong, and back on a second press", () => {
  const order = ["No communication", "Very weak", "Weak", "Very strong"];
  sortBy("Connection strength");
  expect([...new Set(column(3))]).toEqual(order);
  sortBy("Connection strength");
  expect([...new Set(column(3))]).toEqual(order.toReversed());
});

test("picked companies stay picked through a sort, and the top box tells some from all", () => {
  toggle("Select Maple Orbit — Montréal");
  sortBy("Connection strength");
  expect(box("Select Maple Orbit — Montréal").props.checked).toBe(true);
  expect(box("Select all companies").props).toMatchObject({ checked: false, indeterminate: true });

  toggle("Select all companies");
  expect(box("Select all companies").props).toMatchObject({ checked: true, indeterminate: false });
  toggle("Select all companies");
  expect(renderer.root.findAllByType(Checkbox).every((node) => !node.props.checked)).toBe(true);
});

test("a company without a website has no link to follow, and the totals count the rest", () => {
  const sahara = rows().find((row) => textContent(row).includes("Sahara Swirl"))!;
  expect(textContent(sahara.findAllByType("td")[4])).toBe("—");
  let stopped = false;
  sahara.findByType("a").props.onClick({ preventDefault: () => { stopped = true; } });
  expect(stopped).toBe(true);
  const linked = column(4).filter((site) => site !== "—").length;
  const totals = textContent(renderer.root.findByType("tfoot"));
  expect(totals).toContain(`${rows().length} count`);
  expect(totals).toContain(`${linked} links`);
});

test("sorting by last interaction goes from the most recent to the oldest, then those never contacted", () => {
  sortBy("Last interaction");
  const order = [...new Set(column(2))];
  expect(order.slice(0, 5)).toEqual(["9 days ago", "15 days ago", "3 weeks ago", "about 1 month ago", "2 months ago"]);
  expect(order.slice(-6)).toEqual(["12 months ago", "over 1 year ago", "almost 2 years ago", "about 2 years ago", "over 2 years ago", "No contact"]);
});
