import assert from "node:assert/strict";
import test from "node:test";

import { parseAutomationHistory } from "./history.ts";

const readAt = "2026-10-24T07:00:00Z";
const entry = (sequence: number) => ({
  id: `event${String(sequence).padStart(20, "0")}`, sequence, recordedAt: readAt, label: "Run finished", detail: "",
});
const page = (entries: unknown[], change: Record<string, unknown> = {}) => ({
  kind: "available", entries, withheld: 0, checkpoint: "next", hasEntries: entries.length > 0, readAt, ...change,
});
const many = (count: number) => Array.from({ length: count }, (_, index) => entry(index));

test("a good page is kept, without any field the page does not show", () => {
  assert.deepEqual(
    parseAutomationHistory({ ...page([{ ...entry(1), prompt: "private" }, entry(5)]), token: "private" }),
    page([entry(1), entry(5)]),
  );
});

test("a reason for having no history is passed on, and an unknown one means unavailable", () => {
  for (const kind of ["invalid", "expired", "unsupported", "unavailable"]) {
    assert.deepEqual(parseAutomationHistory({ kind, detail: "private" }), { kind });
  }
  for (const value of [null, undefined, "available", [], {}, { kind: "ready" }]) {
    assert.deepEqual(parseAutomationHistory(value), { kind: "unavailable" });
  }
});

test("repeated or out of order entries spoil the page", () => {
  for (const entries of [[entry(2), entry(1)], [entry(1), { ...entry(1), id: entry(2).id }], [entry(1), { ...entry(2), id: entry(1).id }], [entry(-1)]]) {
    assert.equal(parseAutomationHistory(page(entries)).kind, "unavailable");
  }
});

test("a page holds at most 100 entries, counting the withheld ones", () => {
  assert.equal(parseAutomationHistory(page(many(100))).kind, "available");
  assert.equal(parseAutomationHistory(page(many(101))).kind, "unavailable");
  assert.equal(parseAutomationHistory(page(many(99), { withheld: 1 })).kind, "available");
  assert.equal(parseAutomationHistory(page(many(99), { withheld: 2 })).kind, "unavailable");
  assert.equal(parseAutomationHistory(page([], { withheld: 3 })).kind, "unavailable", "withheld entries still count as entries");
});

test("text that is too long or broken spoils the page", () => {
  assert.equal(parseAutomationHistory(page([], { checkpoint: "é".repeat(256) })).kind, "available");
  for (const bad of [
    page([], { checkpoint: "é".repeat(257) }),
    page([], { checkpoint: "\ud800" }),
    page([{ ...entry(1), label: "x".repeat(81) }]),
    page([{ ...entry(1), detail: "x".repeat(201) }]),
    page([{ ...entry(1), id: "../../etc/passwd-0000000" }]),
    page([{ ...entry(1), recordedAt: "yesterday" }]),
  ]) assert.equal(parseAutomationHistory(bad).kind, "unavailable");
});
