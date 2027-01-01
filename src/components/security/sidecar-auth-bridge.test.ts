import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// The bridge lives in a .tsx (JSX) so it can't be imported under
// --experimental-strip-types. Extract the inline-script template literal and
// run it against a mock window to exercise real behavior.
const source = readFileSync(new URL("./sidecar-auth-bridge.tsx", import.meta.url), "utf8");
const match = source.match(/SIDECAR_AUTH_BRIDGE = `([\s\S]*?)`;/);
assert.ok(match, "should find the SIDECAR_AUTH_BRIDGE script literal");
const SCRIPT = match[1];

assert.doesNotMatch(source, /import Script from "next\/script"/, "sidecar auth bridge must render a plain server script, not next/script");
assert.match(source, /<script\b/, "sidecar auth bridge renders an inline server document script");

const TOKEN_HEADER = "x-coven-cave-token";

function makeWindow({ search = "", hash = "", origin = "http://localhost:3210" }) {
  const store = new Map<string, string>();
  const fetchCalls: { input: string; init?: { headers?: Headers } }[] = [];
  const webSocketCalls: { url: string; protocols?: string | string[] }[] = [];
  class NativeWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    url: string;
    protocols?: string | string[];
    constructor(url: string | URL, protocols?: string | string[]) {
      this.url = url.toString();
      this.protocols = protocols;
      webSocketCalls.push({ url: this.url, protocols });
    }
  }
  const win = {
    location: {
      search,
      hash,
      pathname: "/",
      origin,
      host: origin.replace(/^https?:\/\//, ""),
      href: origin + "/" + search + hash,
    },
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
    },
    history: { state: { a: 1 }, replaceState(_s: unknown, _t: string, url: string) { win.__replacedUrl = url; } },
    fetch: (input: string, init?: { headers?: Headers }) => { fetchCalls.push({ input, init }); return Promise.resolve("ok"); },
    EventSource: function NativeES() {},
    WebSocket: NativeWebSocket,
    __store: store,
    __fetchCalls: fetchCalls,
    __webSocketCalls: webSocketCalls,
    __replacedUrl: undefined as string | undefined,
  };
  return win;
}

function run(win: ReturnType<typeof makeWindow>) {
  // eslint-disable-next-line no-new-func
  new Function("window", SCRIPT)(win);
}

test("reads the token from the URL hash and strips it", () => {
  const win = makeWindow({ hash: "#covenCaveToken=tok_hash_123" });
  run(win);
  assert.equal(win.__store.get("coven-cave:sidecar-auth-token"), "tok_hash_123");
  assert.equal(win.__replacedUrl, "/", "token must be stripped from the visible URL (no leftover hash/query)");
});

test("still reads the token from the legacy query string", () => {
  const win = makeWindow({ search: "?covenCaveToken=tok_query_9" });
  run(win);
  assert.equal(win.__store.get("coven-cave:sidecar-auth-token"), "tok_query_9");
  assert.equal(win.__replacedUrl, "/");
});

test("preserves other hash/query params while removing only the token", () => {
  const win = makeWindow({ search: "?a=1", hash: "#covenCaveToken=t&keep=2" });
  run(win);
  assert.equal(win.__store.get("coven-cave:sidecar-auth-token"), "t");
  assert.equal(win.__replacedUrl, "/?a=1#keep=2");
});

test("attaches the token header to same-origin /api/ fetches", async () => {
  const win = makeWindow({ hash: "#covenCaveToken=tok_api" });
  run(win);
  await win.fetch("/api/sessions/list", {});
  const last = win.__fetchCalls.at(-1);
  const headers = last?.init?.headers;
  assert.equal(headers?.get(TOKEN_HEADER), "tok_api", "/api/ requests carry the sidecar token header");
});

test("attaches the token query param to same-host PTY WebSockets", () => {
  const win = makeWindow({ hash: "#covenCaveToken=tok_ws" });
  run(win);
  // Same absolute ws:// URL shape as src/lib/pty-ws-bridge.ts: the WS origin
  // (ws://…) never equals the page origin (http://…), so the bridge must
  // match on host, not origin.
  const ws = new win.WebSocket("ws://localhost:3210/api/pty-ws?threadId=t1&cols=80&rows=24");
  assert.equal(
    ws.url,
    "ws://localhost:3210/api/pty-ws?threadId=t1&cols=80&rows=24&covenCaveToken=tok_ws",
    "PTY WebSockets carry the sidecar token because browsers cannot set custom WS headers",
  );
});

test("attaches the token query param to same-host event-plane WebSockets only (#5830)", () => {
  const win = makeWindow({ hash: "#covenCaveToken=tok_ws" });
  run(win);
  const events = new win.WebSocket("ws://localhost:3210/api/events-ws");
  assert.equal(events.url, "ws://localhost:3210/api/events-ws?covenCaveToken=tok_ws");
  const other = new win.WebSocket("ws://localhost:3210/api/other-ws");
  assert.equal(other.url, "ws://localhost:3210/api/other-ws", "only the exact token-bearing paths get the token");
  const cross = new win.WebSocket("ws://evil.example.com/api/events-ws");
  assert.equal(cross.url, "ws://evil.example.com/api/events-ws", "cross-host event sockets must not receive the token");
});

test("keeps the WebSocket readyState statics on the patched constructor", () => {
  const win = makeWindow({ hash: "#covenCaveToken=tok_static" });
  run(win);
  // pty-ws-bridge checks readyState === WebSocket.OPEN off the constructor.
  assert.equal(win.WebSocket.CONNECTING, 0);
  assert.equal(win.WebSocket.OPEN, 1);
  assert.equal(win.WebSocket.CLOSING, 2);
  assert.equal(win.WebSocket.CLOSED, 3);
});

test("does not inject the token into cross-host WebSockets", () => {
  const win = makeWindow({ hash: "#covenCaveToken=tok_cross" });
  run(win);
  const ws = new win.WebSocket("ws://evil.example.com/api/pty-ws");
  assert.equal(ws.url, "ws://evil.example.com/api/pty-ws", "cross-host sockets must not receive the token");
});

test("does not touch non-/api/ or cross-origin fetches", async () => {
  const win = makeWindow({ hash: "#covenCaveToken=tok_x" });
  run(win);
  await win.fetch("https://example.com/thing", {});
  const last = win.__fetchCalls.at(-1);
  assert.ok(last, "the request still goes out");
  // cross-origin: init passed through unchanged (no Headers injected)
  assert.ok(!last.init || !last.init.headers || typeof last.init.headers.get !== "function" || !last.init.headers.get(TOKEN_HEADER));
});

test("no token anywhere → leaves fetch and URL untouched", () => {
  const win = makeWindow({});
  const originalFetch = win.fetch;
  run(win);
  assert.equal(win.fetch, originalFetch, "fetch is not wrapped when there is no token");
  assert.equal(win.__replacedUrl, undefined, "URL is not rewritten when there is no token");
});

console.log("sidecar-auth-bridge.test.ts: ok");
