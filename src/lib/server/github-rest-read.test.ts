import assert from "node:assert/strict";
import test from "node:test";
import { readGitHubRest } from "./github-rest-read.ts";

async function read(token: string | null, reply: Response, path = "/user") {
  const calls: { url: string; headers: Headers }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), headers: new Headers(init?.headers) });
    return reply;
  }) as typeof fetch;
  return { calls, ...(await readGitHubRest(path, token, { fetchImpl, retries: 0 })) };
}

test("a signed-in read sends the token to GitHub only", async () => {
  const { calls, data } = await read("t0ken", Response.json({ login: "sage" }), "/user?per_page=1");
  assert.equal(calls[0].url, "https://api.github.com/user?per_page=1");
  assert.equal(calls[0].headers.get("authorization"), "Bearer t0ken");
  assert.deepEqual(data, { login: "sage" });
});

test("a signed-out read sends no authorization header", async () => {
  assert.equal((await read(null, Response.json({}))).calls[0].headers.has("authorization"), false);
});

test("a reply that is not JSON keeps its status", async () => {
  const { res, data } = await read(null, new Response("<html>", { status: 404 }));
  assert.equal(res.status, 404);
  assert.equal(data, null);
});

test("a whole address is refused, so a token cannot go to another host", async () => {
  for (const path of ["https://evil.example/", "evil.example", ""]) {
    await assert.rejects(readGitHubRest(path, "t0ken", { fetchImpl: () => assert.fail("no request") }), TypeError);
  }
});
