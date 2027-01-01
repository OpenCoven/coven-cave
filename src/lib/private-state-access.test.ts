import assert from "node:assert/strict";
import test from "node:test";

import { privateStateProjectIdsFrom, privateStateRefusal } from "./private-state-access.ts";

const refusal = { ok: false, code: "cave_private_state_write", error: "This folder holds private state." };
const respond = (body: unknown, status = 409) => new Response(JSON.stringify(body), { status });

test("a refused Write grant gives the server's reason and leaves the response readable", async () => {
  const res = respond(refusal);
  assert.equal(await privateStateRefusal(res), "This folder holds private state.");
  assert.deepEqual(await res.json(), refusal);
});

test("any other failure is not taken for a private-state refusal", async () => {
  assert.equal(await privateStateRefusal(respond(refusal, 500)), null);
  assert.equal(await privateStateRefusal(respond({ ...refusal, code: "grant_changed" })), null);
  assert.equal(await privateStateRefusal(respond({ ...refusal, error: "  " })), null);
  assert.equal(await privateStateRefusal(respond({ ...refusal, error: { text: "no" } })), null);
  assert.equal(await privateStateRefusal(respond(null)), null);
  assert.equal(await privateStateRefusal(new Response("<html>Conflict</html>", { status: 409 })), null);
});

test("private-state projects come from the listing, skipping anything that is not an id", () => {
  assert.deepEqual([...privateStateProjectIdsFrom({ privateStateProjectIds: ["cave", 7, null, "notes"] })], ["cave", "notes"]);
});

test("a listing without the field marks no project", () => {
  for (const listing of [null, undefined, {}, { privateStateProjectIds: "cave" }]) {
    assert.equal(privateStateProjectIdsFrom(listing).size, 0);
  }
});
