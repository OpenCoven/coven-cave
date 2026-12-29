import assert from "node:assert/strict";
import test from "node:test";

delete process.env.COVEN_CAVE_AUTH_TOKEN;
const { GET, POST } = await import("./route.ts");

test("occurrence detail route refuses ids outside the grammar without daemon access", async () => {
  for (const [id, occurrenceId] of [["has space", "occ-1"], ["nightly", "../occ"], ["nightly", ""]]) {
    const response = await GET(new Request("http://localhost/api/coven-automations/x/occurrences/y"), { params: Promise.resolve({ id, occurrenceId }) });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { kind: "invalid" });
  }
});

test("a cancelled occurrence read is unavailable, never an absent occurrence", async () => {
  const controller = new AbortController();
  controller.abort();
  const response = await GET(new Request("http://localhost/api/coven-automations/nightly/occurrences/occ-1", { signal: controller.signal }),
    { params: Promise.resolve({ id: "nightly", occurrenceId: "occ-1" }) });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { kind: "unavailable" });
});

test("a cancel or retry is local-origin only, and a malformed one never reaches the daemon", async () => {
  const params = { params: Promise.resolve({ id: "nightly", occurrenceId: "occ-1" }) };
  const post = (body: string, host = "127.0.0.1:3000") => POST(new Request("http://127.0.0.1:3000/api/coven-automations/nightly/occurrences/occ-1", {
    method: "POST", headers: { host, "content-type": "application/json" }, body,
  }), params);
  const valid = JSON.stringify({ command: "cancel", adoptionKey: "cave-0b4d3a2e-6f3c" });
  assert.equal((await post(valid, "remote.example.com")).status, 403);
  for (const body of ["{nope", "{}", JSON.stringify({ command: "retry", adoptionKey: "cave-0b4d3a2e-6f3c" })]) {
    const response = await post(body);
    assert.equal(response.status, 400, body);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { kind: "invalid" });
  }
});
