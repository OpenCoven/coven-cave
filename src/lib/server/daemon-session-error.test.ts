import assert from "node:assert/strict";
import test from "node:test";
import { daemonErrorCode, daemonSessionAlreadyGone } from "./daemon-session-error.ts";

const refused = (code: unknown, status = 404) => ({ ok: false, status, data: { error: { code } } });

test("only Coven's own codes prove a session is gone", () => {
  assert.equal(daemonSessionAlreadyGone(refused("session_not_found")), true);
  assert.equal(daemonSessionAlreadyGone(refused("session_not_live", 409)), true);
  assert.equal(daemonSessionAlreadyGone(refused("forbidden", 403)), false);
});

test("a 404 or 410 from something in between is not proof", () => {
  for (const data of [undefined, null, "Not Found", {}, { error: "session_not_found" }, { code: "session_not_found" }]) {
    assert.equal(daemonSessionAlreadyGone({ ok: false, status: 404, data }), false, JSON.stringify(data));
    assert.equal(daemonErrorCode({ ok: false, status: 410, data }), null);
  }
});

test("a successful reply has no error code", () => {
  assert.equal(daemonErrorCode({ ...refused("session_not_found"), ok: true }), null);
  assert.equal(daemonErrorCode(refused(404)), null);
});
