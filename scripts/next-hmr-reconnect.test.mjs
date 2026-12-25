// Next's dev live-reload client must settle on one connection (vercel/next.js#98212).
//
// Unpatched, a tab that becomes visible while its socket is still connecting
// reconnects about once a second for as long as it stays open: the replaced
// socket's close handler schedules another connection, which replaces the next
// socket, and so on. Turbopack keeps ~1.4 MB for each reconnect, so one such tab
// took a dev server to 150 GB in a day and chats took a minute to load.
//
// This runs the installed client file, so it fails if a Next upgrade drops
// patches/next@*.patch before upstream ships the correction.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { transformSync } from "esbuild";

const require = createRequire(import.meta.url);
const CONNECTING = 0, OPEN = 1, CLOSING = 2, CLOSED = 3;

function loadClient(file) {
  const { code } = transformSync(readFileSync(require.resolve(file), "utf8"), { format: "cjs" });
  let now = 0;
  let nextTimer = 1;
  const timers = new Map();
  const at = (ms, fn) => { timers.set(nextTimer, { due: now + ms, fn }); return nextTimer++; };
  const listeners = {};
  const sockets = [];
  class FakeWebSocket {
    static CONNECTING = CONNECTING; static OPEN = OPEN; static CLOSING = CLOSING; static CLOSED = CLOSED;
    CONNECTING = CONNECTING; OPEN = OPEN; CLOSING = CLOSING; CLOSED = CLOSED;
    readyState = CONNECTING;
    constructor() {
      sockets.push(this);
      at(20, () => { if (this.readyState === CONNECTING) { this.readyState = OPEN; this.onopen?.(); } });
    }
    send() {}
    close() {
      if (this.readyState >= CLOSING) return;
      this.readyState = CLOSING;
      at(5, () => this.drop());
    }
    drop() { this.readyState = CLOSED; this.onclose?.(); }
  }
  const document = { visibilityState: "visible", addEventListener: (type, fn) => { listeners[type] = fn; } };
  const window = {
    WebSocket: FakeWebSocket, console: { log() {} }, location: { reload() { throw new Error("unexpected reload"); } },
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };
  const stub = new Proxy(function () {}, { get: (_, key) => (key === "WEB_SOCKET_MAX_RECONNECTIONS" ? 25 : key === Symbol.toPrimitive ? () => "stub" : stub), apply: () => stub });
  const module = { exports: {} };
  new Function("module", "exports", "require", "self", "window", "document", "WebSocket", "setTimeout", "clearTimeout", "process", code)(
    module, module.exports, () => stub, { __next_r: "request" }, window, document, FakeWebSocket,
    (fn, ms) => at(ms, fn), (id) => timers.delete(id), { env: {} },
  );
  return {
    connect: () => module.exports.createWebSocket(),
    sockets,
    fire: (type) => listeners[type](),
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, t]) => t.due <= end).sort((a, b) => a[1].due - b[1].due)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].due;
        due[1].fn();
      }
      now = end;
    },
  };
}

for (const file of [
  "next/dist/client/dev/hot-reloader/app/web-socket.js",
  "next/dist/esm/client/dev/hot-reloader/app/web-socket.js",
]) {
  for (const event of ["visibilitychange", "online"]) {
    const client = loadClient(file);
    client.connect();
    client.advance(10); // still connecting
    client.fire(event);
    client.advance(60_000);
    assert.ok(client.sockets.length <= 2, `${file}: ${event} while connecting opened ${client.sockets.length} connections in a minute`);
    assert.equal(client.sockets.filter((s) => s.readyState === OPEN).length, 1, `${file}: one live connection remains`);
  }

  // Replacing a socket that is already closing must not restart the loop either.
  {
    const client = loadClient(file);
    client.connect();
    client.advance(50);
    client.sockets[0].readyState = CLOSING;
    client.fire("visibilitychange");
    client.sockets[0].drop();
    client.advance(60_000);
    assert.equal(client.sockets.length, 2, `${file}: a closing socket is replaced once`);
    assert.equal(client.sockets[1].readyState, OPEN);
  }

  // Real disconnects still recover.
  {
    const client = loadClient(file);
    client.connect();
    client.advance(50);
    client.sockets[0].drop();
    client.advance(5_000);
    assert.equal(client.sockets.length, 2, `${file}: a dropped connection is retried`);
    assert.equal(client.sockets[1].readyState, OPEN);
  }
}

console.log("next-hmr-reconnect.test.mjs: ok");
