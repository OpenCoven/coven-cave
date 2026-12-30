import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import type { McpRuntime, McpServerSpec } from "../mcp-connect.ts";
import {
  connectServer,
  listConnectedServers,
  McpRuntimeError,
  removeServer,
  savedServerSpec,
  signInToServer,
  systemMcpRuntimeDeps,
} from "./mcp-runtimes.ts";

// Stand-ins behave as the real commands were measured to (#7172): Claude and
// Copilot refuse a name they already have, Codex takes writes on its app server
// and drops one that is unanswered when its input closes.
const home = mkdtempSync(path.join(tmpdir(), "cave-mcp-"));
after(() => rmSync(home, { recursive: true, force: true }));
const STAND_IN = `
const fs = require("node:fs"), path = require("node:path");
const [runtime, ...args] = process.argv.slice(2);
const home = process.env.STAND_IN_HOME;
fs.appendFileSync(path.join(home, "argv.log"), JSON.stringify([runtime, ...args]) + "\\n");
const file = path.join(home, runtime === "claude" ? ".claude.json" : runtime === "copilot" ? "mcp-config.json" : "codex.json");
const read = () => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return { other: "kept", mcpServers: {} }; } };
const save = (value) => fs.writeFileSync(file, JSON.stringify(value));
const fail = (text) => { console.error(text); process.exit(1); };
const config = read();
const add = (name, entry) => {
  if (process.env.STAND_IN_FAIL && process.env.STAND_IN_FAIL === entry.url) fail("Error: that address is not allowed KEY=" + "sk-" + "abcdefghijklmnopqrstuvwxyz123456");
  if (config.mcpServers[name]) fail(runtime === "claude" ? "MCP server " + name + " already exists in user config" : 'Error: Server "' + name + '" already exists.');
  config.mcpServers[name] = entry; save(config);
};
if (process.env.STAND_IN_HANG) setInterval(() => {}, 1000);
else if (args[0] === "app-server") {
  let text = "";
  process.stdin.on("data", (chunk) => {
    text += chunk;
    const write = text.split("\\n").filter(Boolean).map((line) => JSON.parse(line)).find((m) => m.method === "config/value/write");
    if (!write || process.answering) return;
    process.answering = setTimeout(() => {
      config.mcpServers[write.params.keyPath.replace("mcp_servers.", "")] = write.params.value; save(config);
      console.log(JSON.stringify({ id: 1, result: {} })); console.log(JSON.stringify({ id: 2, result: { status: "ok" } }));
    }, 60);
  });
  process.stdin.on("end", () => process.exit(0));
} else if (args[1] === "list") {
  console.log(JSON.stringify(Object.entries(config.mcpServers).map(([name, entry]) => ({ name, enabled: true, transport: { type: entry.url ? "streamable_http" : "stdio", ...entry }, auth_status: entry.url ? "not_logged_in" : "unsupported" }))));
} else if (args[1] === "add-json") {
  const [name, json] = args.slice(4);
  if (json !== "-") add(name, JSON.parse(json));
  else { let text = ""; process.stdin.on("data", (c) => { text += c; }).on("end", () => add(name, JSON.parse(text))); }
} else if (args[1] === "add") {
  const name = args[2] === "--transport" ? args[4] : args[2];
  add(name, args[2] === "--transport" ? { type: args[3], url: args[5] } : { type: "local", command: args[4], args: args.slice(5) });
} else if (args[1] === "remove") {
  const name = args.at(-1);
  if (!config.mcpServers[name]) fail('No MCP server named "' + name + '" in user scope');
  delete config.mcpServers[name]; save(config);
} else if (args[1] === "login") { if (args[2] === "refused") fail("Sign-in was cancelled"); }
`;
const script = path.join(home, "stand-in.cjs");
writeFileSync(script, STAND_IN);
chmodSync(script, 0o700);

const files: Record<McpRuntime, string> = { claude: ".claude.json", copilot: "mcp-config.json", codex: "codex.json" };
const extra: Record<string, string> = {};
const deps = {
  ...systemMcpRuntimeDeps,
  env: async () => ({ ...process.env, STAND_IN_HOME: home, CLAUDE_CONFIG_DIR: home, COPILOT_HOME: home, ...extra }),
  launch: async (runtime: McpRuntime) => ({ command: process.execPath, fixedArgs: [script, runtime] }),
};
const saved = (runtime: McpRuntime) => JSON.parse(readFileSync(path.join(home, files[runtime]), "utf8"));
const argv = () => (existsSync(path.join(home, "argv.log")) ? readFileSync(path.join(home, "argv.log"), "utf8") : "");
const refuses = (code: McpRuntimeError["code"]) => (error: unknown) => error instanceof McpRuntimeError && error.code === code;

const KEY = "sk-private-1234567890abcdef";
const keyed: McpServerSpec = { name: "voices", command: "uvx", args: ["voices-mcp"], env: { VOICES_KEY: KEY } };
const hosted: McpServerSpec = { name: "linear", url: "https://mcp.linear.app/mcp", transport: "http" };

beforeEach(() => {
  for (const file of [...Object.values(files), "argv.log"]) rmSync(path.join(home, file), { force: true });
  for (const key of Object.keys(extra)) delete extra[key];
});

for (const runtime of ["claude", "codex"] as const) {
  test(`${runtime}: a key is saved, and never reaches a command line or a list`, async () => {
    await connectServer(runtime, keyed, {}, deps);
    assert.equal(saved(runtime).mcpServers.voices.env.VOICES_KEY, KEY);
    const listed = await listConnectedServers(runtime, deps);
    assert.deepEqual(listed, [{ name: "voices", transport: "stdio", target: "uvx voices-mcp", enabled: true }]);
    assert.ok(!argv().includes(KEY));
    assert.equal((await savedServerSpec(runtime, "voices", deps))?.env?.VOICES_KEY, KEY);
  });
}

test("copilot: a key is refused before anything runs, and other servers are saved", async () => {
  await assert.rejects(connectServer("copilot", keyed, {}, deps), refuses("private"));
  assert.equal(argv(), "");
  await connectServer("copilot", hosted, {}, deps);
  await connectServer("copilot", { name: "local", command: "npx", args: ["-y", "a b"] }, {}, deps);
  assert.deepEqual((await listConnectedServers("copilot", deps)).map((server) => [server.name, server.target]), [
    ["linear", "https://mcp.linear.app/mcp"], ["local", "npx -y a b"],
  ]);
});

for (const runtime of ["claude", "codex", "copilot"] as const) {
  test(`${runtime}: a name in use is kept unless replacing was asked for`, async () => {
    await connectServer(runtime, hosted, {}, deps);
    const next = { ...hosted, url: "https://mcp.linear.app/v2" };
    await assert.rejects(connectServer(runtime, next, {}, deps), refuses("exists"));
    assert.equal(saved(runtime).mcpServers.linear.url, hosted.url);
    await connectServer(runtime, next, { replace: true }, deps);
    assert.equal(saved(runtime).mcpServers.linear.url, next.url);
    if (runtime !== "codex") assert.equal(saved(runtime).other, "kept", "nothing else in the settings moved");
  });
}

test("a replacement that fails puts the old one back, and its message hides secrets", async () => {
  await connectServer("claude", hosted, {}, deps);
  const next = { ...hosted, url: "https://bad.example/mcp" };
  extra.STAND_IN_FAIL = next.url;
  await assert.rejects(connectServer("claude", next, { replace: true }, deps), (error: Error) =>
    refuses("failed")(error) && error.message.startsWith("Claude Code said: ") && !error.message.includes("sk-abcdef"));
  assert.equal(saved("claude").mcpServers.linear.url, hosted.url);
});

test("codex: an older kind of link it can't use is refused, not saved", async () => {
  await assert.rejects(connectServer("codex", { ...hosted, transport: "sse" }, {}, deps), refuses("unsupported"));
  assert.equal(argv(), "");
});

test("a link's query and a secret in a command are left out of the list", async () => {
  writeFileSync(path.join(home, files.claude), JSON.stringify({ mcpServers: {
    a: { type: "http", url: `https://mcp.example.com/mcp?key=${KEY}`, headers: { Authorization: `Bearer ${KEY}` } },
    b: { command: "npx", args: ["thing", "--api-key", KEY], disabled: true },
    broken: { nothing: true },
  } }));
  const listed = await listConnectedServers("claude", deps);
  assert.equal(listed[0]!.target, "https://mcp.example.com/mcp");
  assert.deepEqual(listed.map((server) => server.enabled), [true, false]);
  assert.ok(!JSON.stringify(listed).includes(KEY), JSON.stringify(listed));
});

test("no settings file is an empty list, and a damaged one is left alone", async () => {
  assert.deepEqual(await listConnectedServers("claude", deps), []);
  writeFileSync(path.join(home, files.claude), "{ not json");
  await assert.rejects(listConnectedServers("claude", deps), refuses("failed"));
  await assert.rejects(connectServer("claude", hosted, {}, deps), refuses("failed"));
  assert.equal(readFileSync(path.join(home, files.claude), "utf8"), "{ not json");
});

test("removing, signing in, and a runtime that isn't installed", async () => {
  await connectServer("codex", hosted, {}, deps);
  assert.equal((await listConnectedServers("codex", deps))[0]!.signIn, "needed");
  await removeServer("codex", "linear", deps);
  assert.deepEqual(await listConnectedServers("codex", deps), []);
  await assert.rejects(removeServer("claude", "linear", deps), refuses("missing"));
  await signInToServer("claude", "linear", deps);
  await assert.rejects(signInToServer("claude", "refused", deps), refuses("failed"));
  const missing = { ...deps, launch: async () => ({ command: path.join(home, "not-here"), fixedArgs: [] }) };
  await assert.rejects(removeServer("claude", "linear", missing), refuses("unavailable"));
});
