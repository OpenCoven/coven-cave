import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { detectRemote } from "./detect-remote.ts";

afterEach(() => mock.restoreAll());

const signal = new AbortController().signal;
const answer = (body: string, status = 200) =>
  mock.method(globalThis, "fetch", async () => new Response(body, { status }));

test("a folder name with spaces and symbols reaches the server whole", async () => {
  const fetched = answer(JSON.stringify({ ok: true, remote: "OpenCoven/coven-cave" }));
  assert.equal(await detectRemote("/work/R&D #1/my app", signal), "OpenCoven/coven-cave");
  const url = new URL(String(fetched.mock.calls[0].arguments[0]), "http://cave.test");
  assert.equal(url.searchParams.get("dir"), "/work/R&D #1/my app");
  assert.equal(url.searchParams.get("remote"), "1");
});

test("a folder with no usable remote gives null", async () => {
  for (const [body, status] of [
    [JSON.stringify({ ok: true, remote: null }), 200],
    [JSON.stringify({ ok: true, remote: { owner: "OpenCoven" } }), 200],
    [JSON.stringify({ ok: false, remote: "OpenCoven/stale" }), 200],
    [JSON.stringify({ ok: true, remote: "OpenCoven/stale" }), 403],
    ["<html>Server error</html>", 500],
  ] as const) {
    answer(body, status);
    assert.equal(await detectRemote("/work", signal), null, body);
  }
});

test("leaving the dialog cancels the check without an error", async () => {
  mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
    init?.signal?.throwIfAborted();
    return Response.json({ ok: true, remote: "OpenCoven/coven-cave" });
  });
  assert.equal(await detectRemote("/work", AbortSignal.abort()), null);
});
