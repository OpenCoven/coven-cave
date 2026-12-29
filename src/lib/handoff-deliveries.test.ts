import assert from "node:assert/strict";
import test from "node:test";
import {
  mergeHandoffDeliveries,
  parseHandoffDeliveryRecords,
  parseHandoffLedger,
  type HandoffDelivery,
} from "./handoff-deliveries.ts";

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

const echo = { id: "echo", display_name: "Echo" };
const sent = (over = {}) => ({
  familiarId: "echo", projectRoot: "/work/cave", sessionId: "chat-1", sentAt: "2026-12-29T10:00:00.000Z", ...over,
});

test("the server's record names the chat and replaces this device's older note", () => {
  const merged = mergeHandoffDeliveries([delivery("echo", "2026-12-13T10:00:00.000Z")], [sent()], [echo]);
  assert.deepEqual(merged, [{
    familiarId: "echo", familiarName: "Echo", projectRoot: "/work/cave", projectName: "cave",
    sentAt: "2026-12-29T10:00:00.000Z", sessionId: "chat-1",
  }]);
});

test("a note for somewhere the server doesn't know is kept, oldest first", () => {
  const merged = mergeHandoffDeliveries(
    [delivery("nova", "2026-12-13T10:00:00.000Z")],
    [sent({ sessionId: null }), sent({ familiarId: "gone", projectRoot: "C:\\work\\docs\\", sentAt: "2026-12-01T10:00:00.000Z" })],
    [echo],
  );
  assert.deepEqual(merged.map((entry) => [entry.familiarName, entry.projectName, entry.sessionId]), [
    ["gone", "docs", "chat-1"], ["NOVA", "Cave", undefined], ["Echo", "cave", null],
  ]);
});

test("an answer from the server that isn't a delivery is ignored", () => {
  assert.equal(parseHandoffDeliveryRecords({ ok: false, deliveries: [sent()] }), null);
  assert.equal(parseHandoffDeliveryRecords(null), null);
  assert.deepEqual(parseHandoffDeliveryRecords({ ok: true, deliveries: [sent(), { familiarId: "x" }, sent({ sentAt: "soon" })] }), [sent()]);
});
