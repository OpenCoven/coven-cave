import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import { textContent } from "../../../tests/fixtures/react-rendered-text.ts";
import { CiCheckList, CiChecksBar } from "./ci-checks-bar";

vi.mock("@/lib/icon", () => ({ Icon: () => null }));
vi.mock("next/dynamic", () => ({ default: () => ({ summary }: { summary: string }) => <div role="img" aria-label={summary} /> }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const counts = { passing: 4, pending: 0, failing: 1, reported: 5, unreported: 0 };
const rows = () => renderer.root.findAllByType("li").map((row) => textContent(row).trim());

test("every state keeps its count and its word, even at zero", () => {
  act(() => { renderer = create(<CiCheckList counts={counts} complete />); });
  expect(rows()).toEqual(["4 passing", "0 pending", "1 failing"]);
});

test("pull requests with no checks, and a list that was cut short, are said", () => {
  act(() => { renderer = create(<CiCheckList counts={{ ...counts, unreported: 2 }} complete={false} />); });
  expect(rows()).toEqual(["4 passing", "0 pending", "1 failing", "2 no checks", "partial list"]);
});

test("the strip says its split in words, and only 'at least' when the list was cut short", () => {
  const spoken = () => renderer.root.findByProps({ role: "img" }).props["aria-label"];
  act(() => { renderer = create(<CiChecksBar counts={counts} complete />); });
  expect(spoken()).toBe("Checks on 5 pull requests: 4 passing, 0 pending, 1 failing.");
  act(() => renderer.update(<CiChecksBar counts={counts} complete={false} />));
  expect(spoken()).toContain("at least 5 pull requests");
});
