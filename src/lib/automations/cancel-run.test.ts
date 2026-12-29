import assert from "node:assert/strict";
import test from "node:test";
import { cancelRunMessage, canCancelOccurrence, keepsCancelKey, parseCancelRunResult } from "./cancel-run.ts";

test("Cancel is offered only while Coven can still stop something", () => {
  for (const state of ["planned", "eligible", "claimed", "dispatching", "running"] as const) assert.equal(canCancelOccurrence(state), true, state);
  for (const state of ["recovering", "recovery_required", "succeeded", "failed", "cancelled", "timed_out", "skipped", "superseded", "unrecognized"] as const) {
    assert.equal(canCancelOccurrence(state), false, state);
  }
});

test("only Cave's own answers are read; anything else says nothing was confirmed", () => {
  for (const good of [
    { kind: "cancelled" }, { kind: "recovery" }, { kind: "pending", resend: true }, { kind: "pending", resend: false },
    { kind: "refused", code: "ILLEGAL_TRANSITION" }, { kind: "unknown" }, { kind: "unsupported" }, { kind: "unavailable" }, { kind: "invalid" }, { kind: "absent" },
  ]) assert.deepEqual(parseCancelRunResult(good), good);
  for (const bad of [null, "cancelled", {}, { kind: "done" }, { kind: "pending" }, { kind: "refused", code: "made up" }]) {
    assert.deepEqual(parseCancelRunResult(bad), { kind: "unknown" });
  }
});

test("a pending cancel never reads as cancelled", () => {
  assert.equal(cancelRunMessage({ kind: "cancelled" }), "Run cancelled.");
  for (const resend of [true, false]) {
    const said = cancelRunMessage({ kind: "pending", resend });
    assert.match(said, /^Cancel requested\./);
    assert.doesNotMatch(said, /cancelled/i);
  }
  assert.match(cancelRunMessage({ kind: "unknown" }), /couldn't confirm/);
  assert.match(cancelRunMessage({ kind: "recovery" }), /can't tell how the work ended/);
  assert.match(cancelRunMessage({ kind: "refused", code: "ILLEGAL_TRANSITION" }), /already ended|nothing left/i);
});

test("the same request is repeated only when Coven can still move it forward", () => {
  assert.equal(keepsCancelKey({ kind: "pending", resend: true }), true);
  assert.equal(keepsCancelKey({ kind: "unknown" }), true);
  // Coven stored this refusal under the key: repeating the key repeats the refusal.
  assert.equal(keepsCancelKey({ kind: "pending", resend: false }), false);
  assert.equal(keepsCancelKey({ kind: "refused", code: "INTERNAL" }), false);
  assert.equal(keepsCancelKey({ kind: "cancelled" }), false);
});
