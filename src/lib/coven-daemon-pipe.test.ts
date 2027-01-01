// Cave's requests to Coven go through the Windows pipe check (#7256).
import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { callDaemonTarget, type DaemonTarget } from "./coven-daemon.ts";
import { CovenPipeError, type CovenPipeRefusalCode } from "./server/coven-pipe.ts";

async function daemon(t: TestContext) {
  const requests: string[] = [];
  const server = http.createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    response.setHeader("content-type", "application/json");
    response.end('{"ok":true}');
  });
  const address = path.join(os.tmpdir(), `cd-${process.pid}-${Math.random().toString(36).slice(2, 8)}.sock`);
  server.listen(address);
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { address, requests };
}

const local = (socketPath: string): DaemonTarget => ({ mode: "local", label: "This computer", socketPath });
const PIPE = "\\\\.\\pipe\\coven-test";

test("a request to this computer's Coven uses the checked connection", async (t) => {
  const { address, requests } = await daemon(t);
  const asked: string[] = [];
  const response = await callDaemonTarget(local(PIPE), {
    path: "/api/v1/health",
    connectLocal: (socketPath) => { asked.push(socketPath); return () => net.connect(address); },
  });
  assert.deepEqual(response.data, { ok: true });
  assert.deepEqual(asked, [PIPE]);
  assert.deepEqual(requests, ["GET /api/v1/health"]);
});

test("where there is nothing to check, the socket path is used as before", async (t) => {
  const { address } = await daemon(t);
  const response = await callDaemonTarget(local(address), { path: "/api/v1/health", connectLocal: () => undefined });
  assert.equal(response.ok, true);
});
