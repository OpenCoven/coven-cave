import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test } from "vitest";
import type { TaskClaim } from "@/lib/cave-board-types";
import { textContent } from "../../../tests/fixtures/react-rendered-text";
import { ChartRoomClaimRecord } from "./chart-room-claim-record";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

function show(over: Partial<TaskClaim>) {
  const claim: TaskClaim = {
    id: "claim-1",
    subject: "Release notes",
    state: "claimed",
    source: "https://example.test/notes",
    observer: "Nova",
    observedAt: "2026-05-01T12:00:00.000Z",
    revision: "1",
    ...over,
  };
  act(() => { renderer = create(<ChartRoomClaimRecord claim={claim} />); });
  return { heading: textContent(renderer.root.findByType("button")), record: textContent(renderer.root.findByType("dl")) };
}

test.each([
  ["claimed", "Claimed · reported by a source"],
  ["acknowledged", "Acknowledged · receipt confirmed"],
  ["verified", "Verified · primary record inspected"],
] as const)("a %s claim says how far it was checked", (state, words) => {
  const { heading, record } = show({ state });
  expect(heading).toContain("Release notes");
  expect(heading).toContain(words);
  expect(record).toContain("https://example.test/notes");
  expect(record).toContain("Nova");
});

test("an operator's word without a source never reads as an inspected record", () => {
  const { heading, record } = show({ state: "verified", source: "", operatorVerifiedWithoutSource: true });
  expect(heading).toContain("verified by operator, no source attached");
  expect(heading).not.toContain("primary record inspected");
  expect(record).toContain("No source attached");
});
