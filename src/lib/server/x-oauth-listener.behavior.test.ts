// Exercise only the production HTTP transport, with no OAuth credentials/state.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, get, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { createConnection } from "node:net";
import { createContext, runInContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import { transformSync } from "esbuild";

type Listener = { close(): void | Promise<void> };
type Listen = (options: { host: string; port: number; onRequest: (request: IncomingMessage, response: ServerResponse) => Promise<void> }) => Promise<Listener>;

function transport() {
  const source = readFileSync(new URL("./x-oauth.ts", import.meta.url), "utf8");
  const ast = ts.createSourceFile("x-oauth.ts", source, ts.ScriptTarget.Latest, true);
  const names = new Set(["defaultListen", "callbackHtml"]);
  const selected = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name && names.has(node.name.text));
  assert.equal(selected.length, 2);
  let server!: Server;
  const module = { exports: {} as { defaultListen: Listen } };
  runInContext(transformSync(selected.map((node) => node.getText(ast)).join("\n") + "\nexport { defaultListen };", { loader: "ts", format: "cjs" }).code,
    createContext({ module, exports: module.exports, setTimeout, clearTimeout,
      createServer(...args: Parameters<typeof createServer>) { server = createServer(...args); return server; },
    }));
  return { listen: module.exports.defaultListen, server: () => server };
}

async function bounded<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer!: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([promise, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("HTTP listener close exceeded fixture deadline")), ms); })]);
  } finally { clearTimeout(timer); }
}

test("X OAuth listener close drains an unfinished owned response within a finite deadline", { timeout: 5000 }, async () => {
  const h = transport();
  let received!: () => void;
  const request = new Promise<void>((resolve) => { received = resolve; });
  const listener = await h.listen({ host: "127.0.0.1", port: 0, onRequest: async () => { received(); } });
  const address = h.server().address();
  assert.ok(address && typeof address !== "string");
  const client = createConnection({ host: "127.0.0.1", port: address.port });
  client.on("error", () => {});
  try {
    await once(client, "connect");
    client.write("GET /hold HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
    await bounded(request, 1000);
    await bounded(Promise.resolve(listener.close()), 1500);
    assert.equal(h.server().listening, false);
  } finally {
    client.destroy();
    h.server().closeAllConnections();
    h.server().close();
  }
});

test("X OAuth graceful close preserves the current callback response", { timeout: 5000 }, async () => {
  const h = transport();
  let closing: Promise<void> | undefined;
  const listener = await h.listen({ host: "127.0.0.1", port: 0, onRequest: async (_req, res) => {
    closing = Promise.resolve(listener.close());
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("Connected. Return to Cave.");
  } });
  const address = h.server().address();
  assert.ok(address && typeof address !== "string");
  try {
    const body = await bounded(new Promise<string>((resolve, reject) => {
      const request = get({ host: "127.0.0.1", port: address.port, agent: false }, (response) => {
        let text = "";
        response.on("data", (chunk: Buffer) => { text += chunk; });
        response.on("end", () => resolve(text));
        response.on("error", reject);
      });
      request.on("error", reject);
    }), 1500);
    assert.equal(body, "Connected. Return to Cave.");
    assert.ok(closing);
    await bounded(closing, 1500);
  } finally { h.server().closeAllConnections(); h.server().close(); }
});

test("X OAuth listener refuses excess connections while admitted clients remain live", { timeout: 5000 }, async () => {
  const h = transport();
  const listener = await h.listen({ host: "127.0.0.1", port: 0, onRequest: async () => {} });
  const address = h.server().address();
  assert.ok(address && typeof address !== "string");
  const clients: ReturnType<typeof createConnection>[] = [];
  try {
    for (let index = 0; index < 17; index++) {
      const client = createConnection({ host: "127.0.0.1", port: address.port });
      clients.push(client);
      client.on("error", () => {});
      await bounded(once(client, "connect"), 1000);
    }
    await bounded(new Promise<void>((resolve) => {
      const excess = clients.at(-1)!;
      if (excess.destroyed) resolve();
      else excess.once("close", () => resolve());
    }), 1000);
    const active = await new Promise<number>((resolve, reject) => h.server().getConnections((error, count) => error ? reject(error) : resolve(count)));
    assert.equal(active, 16);
    assert.equal(clients.slice(0, 16).every((client) => !client.destroyed), true);
  } finally {
    for (const client of clients) client.destroy();
    await bounded(Promise.resolve(listener.close()), 1500);
    h.server().closeAllConnections();
  }
});
