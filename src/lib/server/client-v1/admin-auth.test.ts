import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";

import { CLIENT_V1_ADMIN_HEADER, TOKEN_HEADER } from "../../../proxy-helpers.ts";
import { requireClientV1Admin } from "./admin-auth.ts";

const ORIGIN = "http://127.0.0.1:3020";
const NAMES = ["COVEN_CAVE_AUTH_TOKEN", "COVEN_CAVE_LOCAL_PEER_SECRET", "COVEN_CAVE_BUNDLE"] as const;
const saved = NAMES.map((name) => process.env[name]);

beforeEach(() => { for (const name of NAMES) delete process.env[name]; });
afterEach(() => {
  NAMES.forEach((name, index) => {
    const value = saved[index];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  });
});

/** The refusal a caller sees, or null when it is let in. */
async function refusal(headers: Record<string, string>, mutation = false): Promise<string | null> {
  const response = requireClientV1Admin(new Request(`${ORIGIN}/api/client/v1/admin/status`, { headers }), { mutation });
  return response && `${response.status} ${(await response.json()).error.code}`;
}

test("the desktop app lets in only its own token", async () => {
  process.env.COVEN_CAVE_AUTH_TOKEN = "launch-token";
  process.env.COVEN_CAVE_LOCAL_PEER_SECRET = "local-secret";
  assert.equal(await refusal({ [TOKEN_HEADER]: "launch-token" }), null);
  assert.equal(await refusal({ [TOKEN_HEADER]: "launch-tokem" }), "401 unauthorized");
  assert.equal(await refusal({}), "401 unauthorized");
  assert.equal(await refusal({ [CLIENT_V1_ADMIN_HEADER]: "local-secret" }), "401 unauthorized", "the browser marker does not stand in for the token");
});

test("browser development lets in only a caller the proxy marked as local", async () => {
  process.env.COVEN_CAVE_LOCAL_PEER_SECRET = "local-secret";
  assert.equal(await refusal({ [CLIENT_V1_ADMIN_HEADER]: "local-secret" }), null);
  assert.equal(await refusal({ [CLIENT_V1_ADMIN_HEADER]: "1" }), "503 service_unavailable");
  assert.equal(await refusal({}), "503 service_unavailable");
});

test("a packaged app that lost its token, or a blank secret, lets nobody in", async () => {
  process.env.COVEN_CAVE_LOCAL_PEER_SECRET = "local-secret";
  process.env.COVEN_CAVE_BUNDLE = "1";
  process.env.COVEN_CAVE_AUTH_TOKEN = "  ";
  assert.equal(await refusal({ [CLIENT_V1_ADMIN_HEADER]: "local-secret", [TOKEN_HEADER]: "  " }), "503 service_unavailable");
  delete process.env.COVEN_CAVE_BUNDLE;
  process.env.COVEN_CAVE_LOCAL_PEER_SECRET = " ";
  assert.equal(await refusal({ [CLIENT_V1_ADMIN_HEADER]: " " }), "503 service_unavailable");
});

test("a change must also come from Cave's own page, in the app and in the browser", async () => {
  process.env.COVEN_CAVE_LOCAL_PEER_SECRET = "local-secret";
  for (const [header, secret] of [[CLIENT_V1_ADMIN_HEADER, "local-secret"], [TOKEN_HEADER, "launch-token"]]) {
    if (header === TOKEN_HEADER) process.env.COVEN_CAVE_AUTH_TOKEN = secret;
    const admin = { [header]: secret };
    assert.equal(await refusal({ ...admin, origin: ORIGIN, referer: `${ORIGIN}/settings` }, true), null);
    assert.equal(await refusal({ ...admin, referer: `${ORIGIN}/settings` }, true), null);
    assert.equal(await refusal(admin, true), "403 scope_denied");
    assert.equal(await refusal({ ...admin, origin: "https://evil.example" }, true), "403 scope_denied");
    assert.equal(await refusal({ ...admin, origin: ORIGIN, referer: "https://evil.example/" }, true), "403 scope_denied");
  }
});
