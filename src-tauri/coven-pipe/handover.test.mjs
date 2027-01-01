// The one thing the design could not prove on paper (#7256): a pipe opened and
// checked in native code can become an ordinary Node connection.
//
// Needs Windows and a build. The Windows lane sets both paths:
//   COVEN_PIPE_MODULE  the built module
//   COVEN_PIPE_SERVER  the built example, pipe_server.exe
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { closeSync, openSync, realpathSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { createInterface } from "node:readline";
import { test } from "node:test";

const { COVEN_PIPE_MODULE: modulePath, COVEN_PIPE_SERVER: serverPath } = process.env;
const skip = !modulePath || !serverPath ? "needs a Windows build" : false;

function loadPipeModule() {
  const native = { exports: {} };
  process.dlopen(native, modulePath);
  return native.exports;
}

/** Start a pipe with the given access, and collect the lines it prints. */
async function servePipe(t, access) {
  const path = `\\\\.\\pipe\\coven-pipe-test-${randomUUID()}`;
  const child = spawn(serverPath, [path, access], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout });
  const printed = [];
  lines.on("line", (line) => printed.push(line));
  const [first] = await once(lines, "line");
  assert.equal(first, "ready");
  return { path, printed };
}

function ask(socket, { method = "GET", path = "/health", body } = {}) {
  return new Promise((resolve, reject) => {
    const headers = body ? { "content-length": Buffer.byteLength(body) } : {};
    const request = http.request({ createConnection: () => socket, method, path, headers, timeout: 10_000 }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("error", reject);
      response.on("end", () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString() }));
    });
    request.on("timeout", () => request.destroy(new Error("timed out")));
    request.on("error", reject);
    request.end(body);
  });
}

const connect = (pipe, path) => new net.Socket({ fd: pipe.openOwnedPipe(path), readable: true, writable: true });

test("a checked pipe answers an ordinary Node request", { skip }, async (t) => {
  const pipe = loadPipeModule();
  const { path } = await servePipe(t, "coven");
  const reply = await ask(connect(pipe, path));
  assert.deepEqual(reply, { status: 200, body: "GET /health HTTP/1.1\n" });
});

test("a large request and reply arrive whole", { skip }, async (t) => {
  const pipe = loadPipeModule();
  const { path } = await servePipe(t, "coven");
  const body = "coven ".repeat(200_000);
  const reply = await ask(connect(pipe, path), { method: "POST", path: "/big", body });
  assert.equal(reply.body, `POST /big HTTP/1.1\n${body}`);
});

test("several connections work at once", { skip }, async (t) => {
  const pipe = loadPipeModule();
  const { path } = await servePipe(t, "coven");
  const replies = await Promise.all(Array.from({ length: 8 }, async (_, i) => {
    // Between two clients a pipe is briefly busy, as it is for Coven.
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await ask(connect(pipe, path), { path: `/${i}` });
      } catch (error) {
        if (error.code !== "EBUSY" || attempt > 100) throw error;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
  }));
  assert.deepEqual(replies.map((reply) => reply.body), replies.map((_, i) => `GET /${i} HTTP/1.1\n`));
});

test("closing the connection closes the pipe", { skip }, async (t) => {
  const pipe = loadPipeModule();
  const { path, printed } = await servePipe(t, "coven");
  const socket = connect(pipe, path);
  socket.destroy();
  await once(socket, "close");
  for (let waited = 0; printed.length < 2 && waited < 5_000; waited += 20) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.deepEqual(printed, ["ready", "closed without a request"]);
});

const refusal = (pipe, path) => {
  try {
    pipe.openOwnedPipe(path);
  } catch (error) {
    return error.code;
  }
  return "connected";
};

test("refuses a pipe that another account owns", { skip }, async (t) => {
  const pipe = loadPipeModule();
  const { path, printed } = await servePipe(t, "other-owner");
  assert.equal(refusal(pipe, path), "COVEN_PIPE_WRONG_OWNER");
  assert.ok(!printed.some((line) => line.startsWith("asked")), "nothing was sent");
});

test("refuses a pipe that others can use", { skip }, async (t) => {
  const pipe = loadPipeModule();
  const { path, printed } = await servePipe(t, "everyone");
  assert.equal(refusal(pipe, path), "COVEN_PIPE_OPEN_TO_OTHERS");
  assert.ok(!printed.some((line) => line.startsWith("asked")), "nothing was sent");
});

test("refuses a name that is not a pipe on this computer", { skip }, () => {
  const pipe = loadPipeModule();
  const names = [
    "", "coven", "\\\\.\\pipe\\", "\\\\server\\pipe\\coven", "\\\\.\\pipe\\..\\C:\\file", "\\\\.\\pipe\\a/b",
    `\\\\.\\pipe\\${"a".repeat(600)}`, undefined, 7,
  ];
  for (const name of names) assert.equal(refusal(pipe, name), "COVEN_PIPE_NOT_LOCAL", String(name));
});

test("says when nothing is listening", { skip }, () => {
  const pipe = loadPipeModule();
  assert.equal(refusal(pipe, `\\\\.\\pipe\\coven-pipe-test-${randomUUID()}`), "ENOENT");
});

test("names the program serving the pipe", { skip }, async (t) => {
  const pipe = loadPipeModule();
  const { path } = await servePipe(t, "coven");
  const fd = pipe.openOwnedPipe(path);
  const program = pipe.pipeServerProgram(fd);
  const socket = new net.Socket({ fd, readable: true, writable: true });
  // Asking must leave the connection usable.
  assert.equal((await ask(socket)).status, 200);
  assert.equal(realpathSync.native(program).toLowerCase(), realpathSync.native(serverPath).toLowerCase());
});

test("has no program for something that is not a pipe", { skip }, () => {
  const pipe = loadPipeModule();
  const fd = openSync(modulePath, "r");
  assert.equal(pipe.pipeServerProgram(fd), null);
  closeSync(fd);
  for (const other of [undefined, "1", -1]) assert.equal(pipe.pipeServerProgram(other), null, String(other));
});
