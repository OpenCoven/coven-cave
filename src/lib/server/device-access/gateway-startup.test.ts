import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { mock, test } from "node:test";
import { createDeviceAccessGateway } from "./gateway.ts";
import { createDeviceAccessStore } from "./store.ts";

test("missing OS audit metadata allows startup and reads but refuses device-management writes", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "device-audit-metadata-"));
  const store = await createDeviceAccessStore({ root });
  const lookup = mock.method(os, "userInfo", () => { throw new Error("synthetic OS account lookup unavailable"); });
  syncBuiltinESMExports();
  let gateway: ReturnType<typeof createDeviceAccessGateway> | undefined;
  let server: ReturnType<typeof createServer> | undefined;
  const previousError = console.error;
  console.error = () => {};
  try {
    gateway = createDeviceAccessGateway({
      store, isDirectLoopback: (req: IncomingMessage) => !req.headers["x-forwarded-for"],
      sidecarToken: "synthetic-desktop-secret", packaged: true, stampSecret: "synthetic-internal-stamp",
      inventory: async () => { throw new Error("synthetic network inventory unavailable"); },
    });
    assert.equal(lookup.mock.callCount(), 0, "startup must not require an audit label");
    server = createServer((req, res) => {
      void gateway!.handle(req, res).then((handled) => { if (!handled) res.end("core route reached"); });
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const request = (url: string, init?: RequestInit) => fetch(base + url, { ...init, signal: AbortSignal.timeout(5_000) });
    const headers = { "x-coven-cave-token": "synthetic-desktop-secret", "content-type": "application/json", origin: base };
    assert.equal(await (await request("/api/status")).text(), "core route reached");
    assert.equal((await request("/api/device-access/admin", { headers })).status, 200);
    assert.equal(lookup.mock.callCount(), 0, "read-only administration does not need an audit actor");
    for (const [url, method, body] of [
      ["/api/device-access/admin/tailnets", "PUT", { tailnets: ["example.ts.net"] }],
      ["/api/device-access/admin/decision", "POST", { id: "synthetic-device", decision: "allowed" }],
    ] as const) {
      assert.equal((await request(url, { method, body: JSON.stringify(body), headers: { ...headers, "x-forwarded-for": "100.64.0.2" } })).status, 403);
      assert.equal(lookup.mock.callCount(), url.endsWith("tailnets") ? 0 : 1, "remote admission is refused before audit lookup");
      const refused = await request(url, { method, body: JSON.stringify(body), headers });
      assert.equal(refused.status, 503);
      assert.equal((await refused.json()).error, "unavailable");
    }
    const snapshot = await store.snapshot();
    assert.equal(snapshot.enabled, false, "unresolved identity cannot enable a policy");
    assert.equal(snapshot.events.length, 0, "no fabricated actor or mutation receipt is persisted");
    assert.equal(lookup.mock.callCount(), 2);
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await gateway?.close();
    await store.close();
    lookup.mock.restore();
    syncBuiltinESMExports();
    console.error = previousError;
    await rm(root, { recursive: true, force: true });
  }
});
