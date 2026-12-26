import assert from "node:assert/strict";
import test from "node:test";
import { parseHandoffLedger, withHandoffDelivery, type HandoffDelivery } from "./handoff-deliveries.ts";

const delivery = (familiarId: string, sentAt: string): HandoffDelivery => ({
  familiarId,
  familiarName: familiarId.toUpperCase(),
  projectRoot: "/work/cave",
  projectName: "Cave",
  sentAt,
});

test("a malformed or foreign ledger reads as empty instead of throwing", () => {
  for (const raw of [null, "", "{", "[]", "42", '"x"']) {
    assert.deepEqual(parseHandoffLedger(raw), {});
  }
});

test("invalid entries are dropped and valid ones kept", () => {
  const ledger = parseHandoffLedger(JSON.stringify({
    a: [delivery("echo", "2026-12-13T10:00:00.000Z"), { familiarId: "x" }, delivery("nova", "not a date")],
    b: "nope",
    c: [],
  }));
  assert.deepEqual(Object.keys(ledger), ["a"]);
  assert.deepEqual(ledger.a.map((entry) => entry.familiarId), ["echo"]);
});

test("deliveries append newest last and stay bounded per document", () => {
  let ledger = {};
  for (let index = 0; index < 15; index += 1) {
    ledger = withHandoffDelivery(ledger, "doc", delivery(`f${index}`, new Date(2026, 11, 13, 10, index).toISOString()));
  }
  const entries = (ledger as Record<string, HandoffDelivery[]>).doc;
  assert.equal(entries.length, 12);
  assert.equal(entries.at(-1)?.familiarId, "f14");
  assert.equal(entries[0].familiarId, "f3");
});

test("the ledger keeps the most recently sent documents when it overflows", () => {
  let ledger: Record<string, HandoffDelivery[]> = {};
  for (let index = 0; index < 205; index += 1) {
    ledger = withHandoffDelivery(ledger, `doc-${index}`, delivery("echo", new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString()));
  }
  assert.equal(Object.keys(ledger).length, 200);
  assert.ok(ledger["doc-204"]);
  assert.equal(ledger["doc-0"], undefined);
  assert.equal(ledger["doc-4"], undefined);
  assert.ok(ledger["doc-5"]);
});

test("withHandoffDelivery does not mutate its input", () => {
  const original = { doc: [delivery("echo", "2026-12-13T10:00:00.000Z")] };
  const snapshot = JSON.stringify(original);
  withHandoffDelivery(original, "doc", delivery("nova", "2026-12-13T11:00:00.000Z"));
  assert.equal(JSON.stringify(original), snapshot);
});
