// Cave's requests to Coven go through the Windows pipe check (#7256).
import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { callDaemonTarget, type DaemonTarget } from "./coven-daemon.ts";
import { clearDaemonDiagnosticEventsForTests, listDaemonDiagnosticEvents } from "./server/daemon-diagnostics.ts";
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

const refuse = (code: CovenPipeRefusalCode) => {
  const attempts = { count: 0 };
  const connectLocal = () => (_options: unknown, done: unknown) => {
    attempts.count += 1;
    (done as (error: Error) => void)(new CovenPipeError(code));
    return undefined;
  };
  return { attempts, connectLocal };
};

test("a refused pipe is not asked again, and says why", async () => {
  const { attempts, connectLocal } = refuse("COVEN_PIPE_WRONG_OWNER");
  const response = await callDaemonTarget(local(PIPE), { path: "/api/v1/familiars", connectLocal });
  assert.equal(response.ok, false);
  assert.equal(response.status, 0);
  assert.equal(response.error, "another program is using Coven's connection");
  assert.equal(attempts.count, 1, "a second try would meet the same pipe");
});

test("diagnostics record which check failed, without a name or path", async () => {
  clearDaemonDiagnosticEventsForTests();
  const { connectLocal } = refuse("COVEN_PIPE_OPEN_TO_OTHERS");
  await callDaemonTarget(local(PIPE), { path: "/api/v1/health", connectLocal });
  const [event] = listDaemonDiagnosticEvents();
  assert.deepEqual(event.error, {
    classification: "pipe-refused",
    code: "COVEN_PIPE_OPEN_TO_OTHERS",
    message: "another program is using Coven's connection",
  });
  assert.equal(event.endpoint?.classification, "pipe-refused");
  assert.ok(!JSON.stringify(event).includes("coven-test"), "the pipe's name stays out");
});
