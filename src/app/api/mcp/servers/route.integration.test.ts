import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";

// The whole route, with a stand-in Claude Code and a real, tiny server (#7172).
const home = mkdtempSync(path.join(tmpdir(), "cave-mcp-route-"));
after(() => rmSync(home, { recursive: true, force: true }));
const settings = path.join(home, ".claude.json");
const claude = path.join(home, "claude");
writeFileSync(claude, `#!${process.execPath}
const fs = require("node:fs"); const file = ${JSON.stringify(settings)};
const config = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { mcpServers: {} };
const [, verb, , , name, json] = process.argv.slice(2);
const save = () => fs.writeFileSync(file, JSON.stringify(config));
if (verb === "remove") { delete config.mcpServers[name]; save(); }
if (verb === "add-json") { config.mcpServers[name] = JSON.parse(json === "-" ? fs.readFileSync(0, "utf8") : json); save(); }
`);
chmodSync(claude, 0o700);
const server = path.join(home, "server.cjs");
writeFileSync(server, `
if (!process.env.DEMO_KEY) { console.error("Error: DEMO_KEY is missing"); process.exit(1); }
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.method === "initialize") console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { capabilities: { tools: {} } } }));
  if (m.method === "tools/list") console.log(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "a" }] } }));
});`);
process.env.PATH = `${home}${path.delimiter}${process.env.PATH}`;
process.env.CLAUDE_CONFIG_DIR = home;
delete process.env.COVEN_CAVE_BUNDLE;
process.env.COVEN_CAVE_AUTH_TOKEN = "launch-token";
process.env.COVEN_CAVE_LOCAL_PEER_SECRET = "peer";

const { DELETE, GET, POST } = await import("./route.ts");
const KEY = "sk-private-1234567890abcdef";
const call = async (method: "GET" | "POST" | "DELETE", body?: object, headers: Record<string, string> = { "x-coven-cave-token": "launch-token" }) => {
  const request = new Request("http://127.0.0.1:3020/api/mcp/servers?harness=claude", {
    method, headers: { host: "127.0.0.1:3020", "content-type": "application/json", ...headers }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const response = await { GET, POST, DELETE }[method](request);
  const text = await response.text();
  assert.ok(!text.includes(KEY), "no answer carries a key");
  return { status: response.status, body: JSON.parse(text) };
};
const spec = (env?: Record<string, string>) => ({ name: "demo", command: process.execPath, args: [server], ...(env ? { env } : {}) });
const saved = () => (existsSync(settings) ? JSON.parse(readFileSync(settings, "utf8")).mcpServers : {});
const skip = process.platform === "win32" ? "the stand-in is a POSIX script" : false;
beforeEach(() => rmSync(settings, { force: true }));

test("a server is tried first and saved only when it works", { skip }, async () => {
  const bad = await call("POST", { harness: "claude", spec: spec() });
  assert.equal(bad.status, 422);
  assert.match(bad.body.error, /DEMO_KEY is missing/);
  assert.deepEqual(saved(), {});
  const good = await call("POST", { harness: "claude", spec: spec({ DEMO_KEY: "${DEMO_KEY}" }), values: { DEMO_KEY: KEY } });
  assert.deepEqual(good.body, { ok: true, name: "demo", check: { status: "connected", detail: "Connected, with 1 tool.", tools: 1 } });
  assert.equal(saved().demo.env.DEMO_KEY, KEY);
  const list = await call("GET");
  assert.deepEqual([list.body.canChange, list.body.servers.map((item: { name: string }) => item.name)], [true, ["demo"]]);
  assert.equal((await call("POST", { harness: "claude", spec: spec({ DEMO_KEY: KEY }) })).body.code, "exists");
  assert.equal((await call("DELETE", { harness: "claude", name: "demo" })).status, 200);
  assert.deepEqual(saved(), {});
});

test("a program on this computer without the launch token can look, but change nothing", { skip }, async () => {
  const program = { "x-coven-cave-local-peer": "peer" };
  assert.equal((await call("GET", undefined, program)).body.canChange, false);
  assert.equal((await call("POST", { harness: "claude", spec: spec({ DEMO_KEY: KEY }), anyway: true }, program)).status, 403);
  assert.equal((await call("DELETE", { harness: "claude", name: "demo" }, program)).status, 403);
  assert.deepEqual(saved(), {});
});

test("what can't be right is refused before anything runs", async () => {
  for (const [body, code] of [
    [{ harness: "claude", server: "not-listed" }, "unknown"],
    [{ harness: "grok", spec: spec() }, "unsupported"],
    [{ harness: "claude", spec: { ...spec(), name: "--scope" } }, "invalid"],
    [{ harness: "claude", spec: { name: "x", args: [1] } }, "invalid"],
    [{ harness: "codex", spec: { name: "x", url: "https://mcp.example.com/sse", transport: "sse" } }, "unsupported"],
  ] as const) assert.equal((await call("POST", body)).body.code, code, JSON.stringify(body));
});
