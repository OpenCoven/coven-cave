import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { caveWindowOnly } from "./mcp-access.ts";

const saved = { ...process.env };
afterEach(() => {
  for (const key of ["COVEN_CAVE_AUTH_TOKEN", "COVEN_CAVE_BUNDLE", "COVEN_CAVE_LOCAL_PEER_SECRET"]) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});
const status = (headers: Record<string, string> = {}, host = "127.0.0.1:3020") =>
  caveWindowOnly(new Request(`http://${host}/api/mcp/servers`, { method: "POST", headers: { host, ...headers } }))?.status ?? "allowed";

test("with a launch token, only a caller holding it may change connectors", () => {
  process.env.COVEN_CAVE_AUTH_TOKEN = "launch-token";
  process.env.COVEN_CAVE_LOCAL_PEER_SECRET = "peer";
  assert.equal(status({ "x-coven-cave-token": "launch-token" }), "allowed");
  assert.equal(status(), 403);
  assert.equal(status({ "x-coven-cave-token": "wrong" }), 403);
  // What a program a familiar runs can get: the stamp for being on this computer.
  assert.equal(status({ "x-coven-cave-local-peer": "peer" }), 403);
});

test("a phone, another website and another host are refused even with the token", () => {
  process.env.COVEN_CAVE_AUTH_TOKEN = "launch-token";
  const token = { "x-coven-cave-token": "launch-token" };
  assert.equal(status({ ...token, "x-coven-cave-mobile-access": "1" }), 403);
  assert.equal(status({ ...token, origin: "https://example.com" }), 403);
  assert.equal(status(token, "cave.example.ts.net"), 403);
});

test("without a token, browser development is allowed and a packaged app is not", () => {
  delete process.env.COVEN_CAVE_AUTH_TOKEN;
  delete process.env.COVEN_CAVE_BUNDLE;
  assert.equal(status(), "allowed");
  process.env.COVEN_CAVE_BUNDLE = "1";
  assert.equal(status(), 403);
});
