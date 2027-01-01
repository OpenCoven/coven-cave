import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchResource, responseError, type SessionsResponse } from "./familiar-report-data.ts";

const fallback: SessionsResponse = { ok: false, sessions: [] };
const answer = (t: test.TestContext, reply: () => Promise<Response>) => t.mock.method(globalThis, "fetch", reply);

test("a good answer is passed on as it came, never from the browser's cache", async (t) => {
  const request = answer(t, async () => Response.json({ ok: true, sessions: [] }));
  assert.deepEqual(await fetchResource<SessionsResponse>("/api/sessions", fallback), { ok: true, sessions: [] });
  assert.deepEqual(request.mock.calls[0].arguments, ["/api/sessions", { cache: "no-store" }]);
});

test("one failing tile keeps its empty data and says what went wrong", async (t) => {
  const request = answer(t, async () => Response.json({ ok: true, sessions: [] }, { status: 503 }));
  assert.deepEqual(await fetchResource("/api/sessions", fallback), { ...fallback, error: "HTTP 503" });
  request.mock.mockImplementation(async () => { throw new TypeError("Failed to fetch"); });
  assert.deepEqual(await fetchResource("/api/sessions", fallback), { ...fallback, error: "Failed to fetch" });
  request.mock.mockImplementation(async () => { throw "gone"; });
  assert.deepEqual(await fetchResource("/api/sessions", fallback), { ...fallback, error: "request failed" });
  request.mock.mockImplementation(async () => new Response("<html>"));
  const page = await fetchResource("/api/sessions", fallback);
  assert.equal(page.ok, false);
  assert.ok(responseError(page, ""));
});

test("an empty answer is a failure, unless the caller expects one", async (t) => {
  answer(t, async () => Response.json(null));
  assert.deepEqual(await fetchResource("/api/retro", fallback), { ...fallback, error: "empty response" });
  assert.deepEqual(await fetchResource("/api/retro", fallback, { allowEmpty: true }), fallback);
});

test("an error is told only for a failed answer, in its own words when it has some", () => {
  assert.equal(responseError({ ok: true, error: "old" }, "Sessions did not load"), null);
  assert.equal(responseError({ ok: false, error: "HTTP 503" }, "Sessions did not load"), "HTTP 503");
  assert.equal(responseError({ ok: false }, "Sessions did not load"), "Sessions did not load");
});
