import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { CovenPipeError, loadOnce, loadPipeModule, ownedPipeConnector, pipeRefusal, type PipeModule } from "./coven-pipe.ts";

const coded = (code: string) => Object.assign(new Error("native text"), { code });

test("says another program has the connection when the owner or access is wrong", () => {
  for (const code of ["COVEN_PIPE_WRONG_OWNER", "COVEN_PIPE_OPEN_TO_OTHERS"]) {
    const refusal = pipeRefusal(coded(code));
    assert.ok(refusal instanceof CovenPipeError);
    assert.equal(refusal.code, code);
    assert.equal(refusal.message, "another program is using Coven's connection");
  }
});

test("says the check didn't happen when Cave couldn't look", () => {
  for (const code of ["COVEN_PIPE_UNCHECKED", "COVEN_PIPE_NO_CHECK", "COVEN_PIPE_NOT_LOCAL"]) {
    assert.equal(pipeRefusal(coded(code))?.message, "Cave could not check who owns Coven's connection");
  }
});

test("leaves every other failure alone", () => {
  for (const error of [coded("ENOENT"), coded("EBUSY"), new Error("plain"), null, "text"]) {
    assert.equal(pipeRefusal(error), null);
  }
});

const pipeServerProgram = () => "C:\\coven.exe";
const fakeModule: PipeModule = { openOwnedPipe: () => 7, pipeServerProgram };

test("the installed app loads only the module it ships", () => {
  const tried: string[] = [];
  const load = (file: string) => { tried.push(file); return fakeModule; };
  assert.equal(loadPipeModule({ packaged: true, root: "/app", load }), fakeModule);
  assert.deepEqual(tried, ["/app/native/coven-pipe.node"]);
});

test("a development copy loads the one Cargo built", () => {
  const tried: string[] = [];
  const load = (file: string) => { tried.push(file); return fakeModule; };
  loadPipeModule({ packaged: false, root: "/repo", load });
  assert.deepEqual(tried, ["/repo/src-tauri/coven-pipe/target/release/coven_pipe.dll"]);
});

test("a module that is missing or has no check counts as none", () => {
  const missing = () => { throw new Error("no such file"); };
  assert.equal(loadPipeModule({ packaged: true, root: "/app", load: missing }), null);
  assert.equal(loadPipeModule({ packaged: true, root: "/app", load: () => ({}) }), null);
});

const PIPE = "\\\\.\\pipe\\coven-test";

/** A real local server stands in for the pipe; the fake module "opens" it. */
async function daemon(t: TestContext, answer: http.RequestListener = (_, response) => response.end("hello")) {
  const requests: string[] = [];
  const server = http.createServer((request, response) => { requests.push(`${request.method} ${request.url}`); answer(request, response); });
  const address = path.join(os.tmpdir(), `cp-${process.pid}-${Math.random().toString(36).slice(2, 8)}.sock`);
  server.listen(address);
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { requests, makeSocket: () => net.connect(address) };
}

type Connector = NonNullable<ReturnType<typeof ownedPipeConnector>>;

function ask(createConnection: Connector, options: http.RequestOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const request = http.request({ socketPath: PIPE, path: "/health", createConnection, ...options }, (response) => {
      let body = "";
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => resolve(body));
    });
    request.on("timeout", () => request.destroy(new Error("timeout")));
    request.on("error", reject);
    request.end();
  });
}

const refusing = (code: string): PipeModule => ({ openOwnedPipe: () => { throw coded(code); }, pipeServerProgram });

test("a request uses the connection the check returned", async (t) => {
  const { requests, makeSocket } = await daemon(t);
  const opened: string[] = [];
  const pipeModule = { openOwnedPipe: (name: string) => { opened.push(name); return 7; }, pipeServerProgram };
  const connector = ownedPipeConnector(PIPE, { platform: "win32", loadModule: () => pipeModule, makeSocket });
  assert.equal(await ask(connector!), "hello");
  assert.deepEqual(opened, [PIPE]);
  assert.deepEqual(requests, ["GET /health"]);
});

test("a refused pipe is never sent the request", async (t) => {
  const { requests, makeSocket } = await daemon(t);
  const connector = ownedPipeConnector(PIPE, { platform: "win32", loadModule: () => refusing("COVEN_PIPE_WRONG_OWNER"), makeSocket });
  await assert.rejects(ask(connector!), { name: "CovenPipeError", code: "COVEN_PIPE_WRONG_OWNER" });
  assert.deepEqual(requests, []);
});

test("a pipe that isn't there stays an ordinary offline error", async (t) => {
  const { makeSocket } = await daemon(t);
  const connector = ownedPipeConnector(PIPE, { platform: "win32", loadModule: () => refusing("ENOENT"), makeSocket });
  await assert.rejects(ask(connector!), { code: "ENOENT" });
});

test("macOS and Linux connect as before", () => {
  for (const platform of ["darwin", "linux"] as const) {
    assert.equal(ownedPipeConnector("/tmp/coven.sock", { platform, loadModule: () => refusing("COVEN_PIPE_WRONG_OWNER") }), undefined);
  }
});

test("the installed app refuses to connect without the check", async (t) => {
  const { requests, makeSocket } = await daemon(t);
  const connector = ownedPipeConnector(PIPE, { platform: "win32", packaged: true, loadModule: () => null, makeSocket });
  assert.ok(connector, "it must not fall back to an unchecked connection");
  await assert.rejects(ask(connector), { code: "COVEN_PIPE_NO_CHECK" });
  assert.deepEqual(requests, []);
});

test("a development copy without the check says so once, and connects", () => {
  const warnings: string[] = [];
  const options = { platform: "win32", packaged: false, loadModule: () => null, warn: (text: string) => warnings.push(text) } as const;
  assert.equal(ownedPipeConnector(PIPE, options), undefined);
  assert.equal(ownedPipeConnector(PIPE, options), undefined);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /cargo build --release --manifest-path src-tauri\/coven-pipe\/Cargo\.toml/);
});

/** Busy for the first few tries, as a pipe is between two clients. */
const busyFor = (tries: number): PipeModule & { asked: number } => ({
  asked: 0,
  pipeServerProgram,
  openOwnedPipe() {
    this.asked += 1;
    if (this.asked <= tries) throw coded("EBUSY");
    return 7;
  },
});

test("waits out a briefly busy pipe", async (t) => {
  const { makeSocket } = await daemon(t);
  const pipeModule = busyFor(3);
  const connector = ownedPipeConnector(PIPE, { platform: "win32", loadModule: () => pipeModule, makeSocket });
  assert.equal(await ask(connector!), "hello");
  assert.equal(pipeModule.asked, 4);
});

test("gives up on a pipe that stays busy", async (t) => {
  const { makeSocket } = await daemon(t);
  const pipeModule = busyFor(Infinity);
  const connector = ownedPipeConnector(PIPE, { platform: "win32", loadModule: () => pipeModule, makeSocket, busyMs: 60 });
  await assert.rejects(ask(connector!), { code: "EBUSY" });
});

test("a cancelled request stops waiting", async (t) => {
  const { requests, makeSocket } = await daemon(t);
  const pipeModule = busyFor(Infinity);
  const cancel = new AbortController();
  const connector = ownedPipeConnector(PIPE, { platform: "win32", loadModule: () => pipeModule, makeSocket, signal: cancel.signal });
  const asking = ask(connector!, { signal: cancel.signal });
  setTimeout(() => cancel.abort(), 40);
  await assert.rejects(asking, { name: "AbortError" });
  const asked = pipeModule.asked;
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(pipeModule.asked, asked);
  assert.deepEqual(requests, []);
});

test("the module is loaded only on Windows, and once", () => {
  let loads = 0;
  const loadModule = () => { loads += 1; return fakeModule; };
  ownedPipeConnector("/tmp/coven.sock", { platform: "darwin", loadModule });
  assert.equal(loads, 0);
  const once = loadOnce(loadModule);
  ownedPipeConnector(PIPE, { platform: "win32", loadModule: once });
  ownedPipeConnector(PIPE, { platform: "win32", loadModule: once });
  assert.equal(loads, 1);
});

test("a connection that goes silent still times out", async (t) => {
  const { makeSocket } = await daemon(t, () => { /* never answers */ });
  const connector = ownedPipeConnector(PIPE, { platform: "win32", loadModule: () => fakeModule, makeSocket });
  const late = setTimeout(() => assert.fail("no timeout"), 2_000);
  await assert.rejects(ask(connector!, { timeout: 50 }), { message: "timeout" });
  clearTimeout(late);
});

test("the program behind each connection is noted, by descriptor", async () => {
  const asked: number[] = [];
  const noted: (string | null)[] = [];
  const connect = ownedPipeConnector("pipe", {
    platform: "win32",
    loadModule: () => ({ openOwnedPipe: () => 7, pipeServerProgram: (fd: number) => { asked.push(fd); return "C:\\coven.exe"; } }),
    makeSocket: () => new net.Socket(),
    noteProgram: async (program: string | null) => { noted.push(program); },
  });
  await new Promise((resolve) => connect?.({}, resolve));
  assert.deepEqual(asked, [7]);
  assert.deepEqual(noted, ["C:\\coven.exe"]);
});

test("trouble naming the program never costs the connection", async () => {
  const socket = new net.Socket();
  const connect = ownedPipeConnector("pipe", {
    platform: "win32",
    loadModule: () => ({ openOwnedPipe: () => 7, pipeServerProgram: () => { throw new Error("no"); } }),
    makeSocket: () => socket,
    noteProgram: async () => {},
  });
  const connected = await new Promise((resolve, reject) => connect?.({}, (error, made) => (error ? reject(error) : resolve(made))));
  assert.equal(connected, socket);
});
