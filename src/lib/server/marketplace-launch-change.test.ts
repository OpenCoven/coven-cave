import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { launchChanges, launchKey } from "./marketplace-launch-change.ts";

// A cached payload, as the payload store leaves it: <sha256>/<id>/plugin.json.
async function cache(root: string, digest: string, manifest: Record<string, unknown>) {
  const dir = path.join(root, digest, String(manifest.name));
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "plugin.json"), JSON.stringify(manifest));
  await writeFile(path.join(root, digest, "payload.json"), "{}");
}

const unlocked = { fetch: { command: "uvx", args: ["--from", "mcp-server-fetch==2026.12.11", "mcp-server-fetch"] } };
const locked = { fetch: { command: "uvx", args: ["--exclude-newer", "2026-12-17T00:00:00Z", "--from", "mcp-server-fetch==2026.12.11", "mcp-server-fetch"] } };
const record = (version: string) => ({ version, source: "catalog", installedAt: "2026-12-16T00:00:00.000Z" });

test("an installed tool server whose command changed is reported, with both versions", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "launch-change-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cache(root, "a".repeat(64), { name: "fetch", version: "0.1.1", mcpServers: unlocked });
  const changes = await launchChanges(
    { fetch: record("0.1.1") },
    { fetch: { version: "0.1.2", mcpServers: locked } },
    new Set(["fetch"]),
    root,
  );
  assert.deepEqual(changes, { fetch: { from: "0.1.1", to: "0.1.2", known: true } });
});

test("a new version with the same command is not reported", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "launch-change-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cache(root, "b".repeat(64), { name: "fetch", version: "0.1.1", description: "old words", mcpServers: locked });
  const changes = await launchChanges(
    { fetch: record("0.1.1") },
    { fetch: { version: "0.1.2", description: "new words", mcpServers: locked } },
    new Set(["fetch"]),
    root,
  );
  assert.deepEqual(changes, {});
});

test("without the installed version's package, the change is reported as unknown", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "launch-change-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const changes = await launchChanges(
    { fetch: record("0.1.0") },
    { fetch: { version: "0.1.2", mcpServers: locked } },
    new Set(["fetch"]),
    path.join(root, "never-created"),
  );
  assert.deepEqual(changes, { fetch: { from: "0.1.0", to: "0.1.2", known: false } });
});

test("current installs, withdrawn entries and skills are not reported", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "launch-change-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const changes = await launchChanges(
    { fetch: record("0.1.2"), github: record("0.1.1"), notes: record("0.1.0") },
    {
      fetch: { version: "0.1.2", mcpServers: locked },
      github: { version: "0.1.3", mcpServers: { github: { command: "npx", args: ["-y", "x@1"] } } },
      notes: { version: "0.2.0", keywords: ["writing"] },
    },
    new Set(["fetch", "notes"]),
    root,
  );
  assert.deepEqual(changes, {});
});

test("the compared launch is what a runtime runs: command, arguments and URL", () => {
  assert.notEqual(launchKey(unlocked), launchKey(locked));
  assert.equal(launchKey({ b: { url: "https://b" }, a: { command: "npx" } }), launchKey({ a: { command: "npx" }, b: { url: "https://b" } }));
  assert.equal(launchKey({ a: { command: "npx", type: "stdio" } }), launchKey({ a: { command: "npx" } }));
});
