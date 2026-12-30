import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { checkMcpServer, systemMcpCheckDeps } from "./mcp-check.ts";

const home = mkdtempSync(path.join(tmpdir(), "cave-mcp-check-"));
after(() => rmSync(home, { recursive: true, force: true }));
const KEY = "sk-private-1234567890abcdef";
const SERVER = `
const mode = process.argv[2];
if (mode === "crash") { console.error("Error: bad key " + process.env.DEMO_KEY); process.exit(1); }
console.log("Demo server is starting");
const say = (m) => console.log(JSON.stringify({ jsonrpc: "2.0", ...m }));
let text = "";
process.stdin.on("data", (chunk) => {
  text += chunk;
  for (let end = text.indexOf("\\n"); end >= 0; end = text.indexOf("\\n")) {
    const m = JSON.parse(text.slice(0, end)); text = text.slice(end + 1);
    if (mode === "silent") continue;
    if (m.method === "initialize") { say({ id: 90, method: "roots/list" }); say({ id: m.id, result: { capabilities: mode === "toolless" ? {} : { tools: {} } } }); }
    if (m.method === "tools/list") say({ id: m.id, result: m.params?.cursor ? { tools: [{ name: "c" }] } : { tools: [{ name: "a" }, { name: "b" }], nextCursor: "more" } });
  }
});
process.on("SIGTERM", () => { require("node:fs").writeFileSync(process.env.ENDED, "yes"); process.exit(0); });
setInterval(() => {}, 1000);
`;
const script = path.join(home, "server.cjs");
writeFileSync(script, SERVER);
const ended = path.join(home, "ended");
const deps = { ...systemMcpCheckDeps, env: async () => ({ ...process.env, ENDED: ended }), timeoutMs: 20_000 };
const local = (mode: string, timeoutMs = deps.timeoutMs) =>
  checkMcpServer({ name: "demo", command: process.execPath, args: [script, mode], env: { DEMO_KEY: KEY } }, { ...deps, timeoutMs });

test("a server that lists its tools is connected, and is stopped afterwards", async () => {
  assert.deepEqual(await local("fine"), { status: "connected", detail: "Connected, with 3 tools.", tools: 3 });
  if (process.platform !== "win32") assert.ok(existsSync(ended));
  assert.deepEqual(await local("toolless"), { status: "connected", detail: "Connected. It offers no tools.", tools: 0 });
});

test("a server that stops says why, without the key", async () => {
  const check = await local("crash");
  assert.equal(check.status, "failed");
  assert.match(check.detail, /^It stopped before it connected\. It said: Error: bad key/);
  assert.ok(!check.detail.includes(KEY), check.detail);
});

test("a silent server and a missing command each say so", async () => {
  assert.match((await local("silent", 700)).detail, /^It didn't answer in a minute\./);
  assert.deepEqual(await checkMcpServer({ name: "x", command: "cave-no-such-command" }, deps), {
    status: "failed", detail: "cave-no-such-command isn't installed on this computer.",
  });
});

test("a hosted server's answer is read honestly", async () => {
  const hosted = (reachable: boolean, detail: string, headers?: Record<string, string>) =>
    checkMcpServer({ name: "x", url: "https://mcp.example.com", ...(headers ? { headers } : {}) }, { ...deps, probe: async () => ({ reachable, detail }) });
  assert.equal((await hosted(true, "Reachable, sign in to use it")).status, "sign-in");
  assert.equal((await hosted(true, "Reachable, sign in to use it", { Authorization: KEY })).status, "connected");
  assert.equal((await hosted(false, "timed out")).status, "failed");
  assert.equal((await hosted(true, "Reachable (HTTP 406)")).status, "connected");
  assert.match((await hosted(true, "Reachable (HTTP 404)")).detail, /HTTP 404/);
});
