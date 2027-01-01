// Cave's own request code against real Windows pipes (#7256). Needs Windows and
// a build; see handover.test.mjs for the two paths the Windows lane sets.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { callDaemonTarget } from "../../src/lib/coven-daemon.ts";
import { inspectDaemonAddress } from "../../src/lib/daemon-socket-occupancy.ts";
import { ownedPipeConnector } from "../../src/lib/server/coven-pipe.ts";

const { COVEN_PIPE_MODULE: modulePath, COVEN_PIPE_SERVER: serverPath } = process.env;
const skip = !modulePath || !serverPath ? "needs a Windows build" : false;

const connectLocal = (socketPath, options) => ownedPipeConnector(socketPath, {
  ...options,
  packaged: true,
  loadModule: () => {
    const native = { exports: {} };
    process.dlopen(native, modulePath);
    return native.exports;
  },
});

async function servePipe(t, access) {
  const socketPath = `\\\\.\\pipe\\coven-cave-test-${randomUUID()}`;
  const child = spawn(serverPath, [socketPath, access], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout });
  const asked = [];
  lines.on("line", (line) => { if (line.startsWith("asked")) asked.push(line); });
  await once(lines, "line");
  return { target: { mode: "local", label: "Local daemon", socketPath }, asked };
}

test("Cave talks to a pipe this account owns", { skip }, async (t) => {
  const { target, asked } = await servePipe(t, "coven");
  const response = await callDaemonTarget(target, { method: "POST", path: "/api/v1/x", body: { hello: "coven" }, connectLocal });
  // The stand-in answers with plain text, so reaching it reads as malformed.
  assert.equal(response.status, 200);
  assert.deepEqual(asked, ["asked POST /api/v1/x HTTP/1.1"]);
  assert.equal(await inspectDaemonAddress({ socketPath: target.socketPath, connectLocal }), "occupied");
});

for (const [access, code] of [["other-owner", "COVEN_PIPE_WRONG_OWNER"], ["everyone", "COVEN_PIPE_OPEN_TO_OTHERS"]]) {
  test(`Cave sends nothing to a pipe with access "${access}"`, { skip }, async (t) => {
    const { target, asked } = await servePipe(t, access);
    const response = await callDaemonTarget(target, { path: "/api/v1/familiars", connectLocal });
    assert.equal(response.pipeRefusal, code);
    assert.equal(response.error, "another program is using Coven's connection");
    assert.equal(await inspectDaemonAddress({ socketPath: target.socketPath, connectLocal }), "occupied");
    assert.deepEqual(asked, []);
  });
}

test("Cave says Coven is offline when there is no pipe", { skip }, async () => {
  const target = { mode: "local", label: "Local daemon", socketPath: `\\\\.\\pipe\\coven-cave-test-${randomUUID()}` };
  const response = await callDaemonTarget(target, { path: "/api/v1/health", connectLocal });
  assert.equal(response.error, "daemon offline");
  assert.equal(await inspectDaemonAddress({ socketPath: target.socketPath, connectLocal }), "free");
});
