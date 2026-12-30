// @ts-nocheck
/**
 * Who may open Cave's live connections (#6303). The terminal one hands out a
 * shell, so this starts the real server and knocks on its door the way a web
 * page, a forged header and a paired phone would. Only Next.js is replaced: it
 * draws pages, and plays no part in these connections.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const posix = { skip: process.platform === "win32" && "the stand-in shell is a POSIX script" };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "server-connections-")));
const TOKEN = "stand-in-sidecar-token";
let server;
after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const stopped = new Promise((resolve) => server.once("exit", resolve));
    // Cave closes its terminals on a normal stop. A forced one can leave a
    // terminal that was still starting, so it is only the fallback.
    server.kill("SIGTERM");
    const force = setTimeout(() => server.kill("SIGKILL"), 20_000);
    await stopped;
    clearTimeout(force);
  }
  rmSync(scratch, { recursive: true, force: true });
});

async function freePort() {
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/** Start `server.ts` with a scratch home and a shell that only says hello. */
async function start() {
  const stub = path.join(scratch, "stub-next.mjs");
  writeFileSync(stub, `
    import { registerHooks } from "node:module";
    const source = "export default () => ({ prepare: async () => {}, getRequestHandler: () => (_req, res) => res.end(), getUpgradeHandler: () => async (_req, socket) => socket.destroy(), close: async () => {} });";
    const url = "data:text/javascript," + encodeURIComponent(source);
    registerHooks({ resolve: (name, context, next) => name === "next" ? { url, shortCircuit: true } : next(name, context) });
  `);
  const shell = path.join(scratch, "shell");
  writeFileSync(shell, "#!/bin/sh\necho stand-in shell\nexec cat\n");
  chmodSync(shell, 0o755);
  const home = path.join(scratch, "home");
  mkdirSync(path.join(home, "cave"), { recursive: true });
  const port = await freePort();
  server = spawn(process.execPath, ["--import", pathToFileURL(stub).href, path.join(root, "server.ts")], {
    cwd: root,
    env: {
      PATH: process.env.PATH, HOME: home, TMPDIR: scratch, SHELL: shell, NODE_ENV: "production",
      COVEN_HOME: home, COVEN_CAVE_HOME: path.join(home, "cave"), COVEN_CAVE_PORT: String(port),
      COVEN_CAVE_AUTH_TOKEN: TOKEN, COVEN_CAVE_EVENT_PLANE_ENABLED: "1", COVEN_CAVE_HEAP_MONITOR: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the server didn't start:\n${output}`)), 60_000);
    const read = (chunk) => {
      output += chunk;
      if (output.includes("> Ready on")) { clearTimeout(timer); resolve(); }
    };
    server.stdout.on("data", read);
    server.stderr.on("data", read);
    server.once("exit", (code) => { clearTimeout(timer); reject(new Error(`the server stopped (${code}):\n${output}`)); });
  });
  return port;
}

/** Ask for a live connection. Resolves with the HTTP status; 101 is a yes. */
function knock(port, target, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1", port, path: target, headers: {
        host: `127.0.0.1:${port}`, connection: "Upgrade", upgrade: "websocket",
        "sec-websocket-version": "13", "sec-websocket-key": "AAAAAAAAAAAAAAAAAAAAAA==", ...headers,
      },
    });
    req.setTimeout(20_000, () => req.destroy(new Error(`no answer for ${target}`)));
    req.once("upgrade", (res, socket) => { socket.destroy(); resolve(res.statusCode); });
    req.once("response", (res) => { res.resume(); resolve(res.statusCode); });
    req.once("error", reject);
    req.end();
  });
}

test("only this computer's own pages and a paired device get a live connection", posix, async () => {
  const port = await start();
  let thread = 0;
  const doors = [["the terminal", () => `/api/pty-ws?threadId=t${thread++}`], ["live updates", () => "/api/events-ws?"]];
  for (const [name, door] of doors) {
    const ask = (headers, extra = "") => knock(port, door() + extra, headers);
    assert.equal(await ask({ origin: `http://127.0.0.1:${port}` }), 101, `${name}: Cave's own page`);
    assert.equal(await ask({ origin: "https://evil.example" }), 403, `${name}: another website`);
    assert.equal(await ask({ origin: "null" }), 403, `${name}: a sandboxed page`);
    assert.equal(await ask({ host: "evil.example", origin: "http://evil.example" }), 403, `${name}: a website name pointed at this computer`);
    assert.equal(await ask({ host: "phone.example" }), 403, `${name}: another device, no token`);
    assert.equal(await ask({ host: "phone.example", "tailscale-user-login": "owner@example.com", "x-forwarded-for": "100.64.0.9" }), 403,
      `${name}: forged Tailscale headers`);
    assert.equal(await ask({ "x-forwarded-for": "100.64.0.9" }), 401, `${name}: a forwarded request, no token`);
    assert.equal(await ask({ host: "phone.example", authorization: "Bearer wrong" }), 403, `${name}: a wrong token`);
    const paired = { host: "phone.example", authorization: `Bearer ${TOKEN}` };
    assert.equal(await ask(paired), 101, `${name}: a paired device`);
    assert.equal(await ask({ ...paired, origin: "https://evil.example" }), 403, `${name}: another website, right token`);
  }
  assert.equal(await knock(port, "/api/pty-ws"), 400, "a terminal needs a name");
  assert.equal(await knock(port, "/api/pty-ws?threadId=x&projectRoot=relative"), 400, "a terminal needs a real folder");
});
