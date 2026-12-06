import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CLIENT_V1_AUTHENTICATED_LIMIT } from "@/lib/server/client-v1/rate-limit.ts";
import { createClientV1Runtime } from "@/lib/server/client-v1/runtime.ts";
import { createPairingExchangePostHandler } from "@/app/api/client/v1/pairing/requests/[id]/exchange/route.ts";
import { createClientV1HpkeTestClient } from "@/lib/server/client-v1/testing/hpke-client.ts";
import { withClientV1HpkeRouteTestAuthority } from "@/lib/server/client-v1/testing/route-authority.ts";
import { LOCAL_PEER_HEADER } from "@/proxy-helpers.ts";
import { createClientV1WatchAccessGetHandler } from "./route.ts";

test("Watch access authenticates a dedicated, revocable, budgeted credential and discloses only access", async () => {
  const root = await mkdtemp(join(tmpdir(), "cave-watch-access-"));
  try {
    const runtime = createClientV1Runtime({ credentialRoot: root, loopbackSecret: "fixture" });
    const handle = createClientV1WatchAccessGetHandler(runtime);
    const client = { appName: "Watch fixture", installationId: "watch-fixture" };
    const pairing = runtime.pairingStore.create({ ...client, scopes: ["watch:read"] });
    const exchange = () => createPairingExchangePostHandler(runtime)(
      new Request(`http://127.0.0.1:3020/api/client/v1/pairing/requests/${pairing.id}/exchange`, {
        method: "POST",
        headers: { [LOCAL_PEER_HEADER]: "fixture", "X-Coven-Pairing-Secret": pairing.secret },
      }), { params: Promise.resolve({ id: pairing.id }) },
    );
    assert.equal((await (await exchange()).json()).error.code, "pairing_pending");
    assert.equal(runtime.pairingStore.decide(pairing.id, "approved", Date.now()), true);
    const exchanged = await exchange();
    assert.equal(exchanged.status, 200);
    const { data: watch } = await exchanged.json();
    assert.deepEqual(watch.credential.scopes, ["watch:read"]);
    const other = await runtime.credentialStore.issue({ ...client, scopes: ["chat:read"] });
    await assert.rejects(runtime.credentialStore.issue({ ...client, scopes: ["chat:read", "watch:read"] }), /on its own/);
    function request(bearer?: string, stamp = "fixture", search = "") {
      const headers = new Headers({ [LOCAL_PEER_HEADER]: stamp });
      if (bearer) headers.set("Authorization", `Bearer ${bearer}`);
      return handle(new Request("http://127.0.0.1:3020/api/client/v1/watch/access" + search, { headers }));
    }

    assert.equal((await request()).status, 401);
    assert.equal((await request(watch.bearer, "untrusted")).status, 401);
    assert.equal((await request(other.bearer)).status, 403);
    assert.equal((await request(watch.bearer, "fixture", "?token=fixture")).status, 400);
    const response = await request(watch.bearer);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const body = await response.json();
    assert.deepEqual(body.data, { access: true, scope: "watch:read" });
    assert.equal(body.identity, undefined);
    assert.equal((await runtime.authenticator.requireScope({ bearer: watch.bearer, scope: "chat:read" })).ok, false);
    for (let i = 2; i < CLIENT_V1_AUTHENTICATED_LIMIT; i++) {
      runtime.rateLimiter.consumeAuthenticated(watch.credential.id);
    }
    const limited = await request(watch.bearer);
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get("Retry-After"));
    await runtime.credentialStore.revoke(watch.credential.id, "fixture");
    assert.equal((await request(watch.bearer)).status, 401);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an enforcing host requires a bound Watch presentation", async () => {
  const root = await mkdtemp(join(tmpdir(), "cave-watch-bound-"));
  const instanceId = "watch-fixture";
  const url = "http://127.0.0.1:3020/api/client/v1/watch/access";
  const now = 5000;
  try {
    await withClientV1HpkeRouteTestAuthority({ instanceId, seed: 63, now }, async authority => {
      const runtime = createClientV1Runtime({
        authority: authority.runtime, credentialRoot: root, loopbackSecret: "fixture", now: () => now,
      });
      const issued = await runtime.credentialStore.issue({
        appName: "Watch fixture", installationId: "fixture", scopes: ["watch:read"],
      });
      const handler = createClientV1WatchAccessGetHandler(runtime);
      assert.equal((await handler(new Request(url, {
        headers: { [LOCAL_PEER_HEADER]: "fixture", authorization: `Bearer ${issued.bearer}` },
      }))).status, 426);
      const prepared = await createClientV1HpkeTestClient({
        authority: authority.authority, instanceId, runtimeNonce: authority.runtimeNonce,
        operation: "watch.access.read", url, method: "GET", issuedAt: now,
        requestNonce: new Uint8Array(32).fill(9),
        authorization: { kind: "bearer", value: issued.bearer },
      });
      const headers = new Headers(prepared.request.headers);
      headers.set(LOCAL_PEER_HEADER, "fixture");
      const inner = await prepared.open(await handler(new Request(prepared.request, { headers })));
      assert.equal(inner.status, 200);
      assert.deepEqual(JSON.parse(new TextDecoder().decode(inner.body)).data, { access: true, scope: "watch:read" });
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
