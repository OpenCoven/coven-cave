import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context);
  },
});

// GET /api/memory answers three ways: the inventory, and two smaller views for
// callers that only count or date files (#6774). This drives the real route
// over a real home so the three cannot drift apart.
const home = await mkdtemp(path.join(tmpdir(), "memory-views-"));
const previousHome = process.env.HOME;
process.env.HOME = home;
try {
  const familiars = path.join(home, ".coven", "workspaces", "familiars");
  const body = `# Notes\n\n${"A line of remembered detail. ".repeat(40)}\n`;
  for (const [familiar, files] of [["nova", ["MEMORY.md", "memory/2026-12-08.md", "memory/2026-12-09.md"]], ["sage", ["MEMORY.md"]]] as const) {
    for (const file of files) {
      const target = path.join(familiars, familiar, file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, body, "utf8");
    }
  }

  const { GET } = await import("./memory/route.ts");
  const get = async (query: string) => {
    const response = await GET(new Request(`http://localhost/api/memory${query}`));
    const text = await response.text();
    return { status: response.status, bytes: text.length, json: JSON.parse(text) };
  };

  const full = await get("");
  assert.equal(full.status, 200);
  assert.equal(full.json.entries.length, 4);
  assert.ok(full.json.entries.every((entry: { excerpt?: string }) => typeof entry.excerpt === "string"), "the inventory still carries excerpts");

  const counts = await get("?view=counts");
  assert.equal(counts.status, 200);
  assert.deepEqual(counts.json, { ok: true, total: 4, counts: { nova: 3, sage: 1 } });

  const stats = await get("?view=stats");
  assert.equal(stats.status, 200);
  assert.equal(stats.json.entries.length, 4);
  for (const stat of stats.json.entries) {
    assert.deepEqual(Object.keys(stat).sort(), ["familiarId", "modified", "relPath"]);
  }
  // Same files, same order, same owners as the inventory.
  assert.deepEqual(
    stats.json.entries.map((entry: { relPath: string; familiarId: string; modified: string }) => [entry.relPath, entry.familiarId, entry.modified]),
    full.json.entries.map((entry: { relPath: string; familiarId: string; modified: string }) => [entry.relPath, entry.familiarId, entry.modified]),
  );
  assert.ok(counts.bytes < full.bytes / 10, `counts ${counts.bytes} of ${full.bytes} bytes`);
  assert.ok(stats.bytes < full.bytes / 4, `stats ${stats.bytes} of ${full.bytes} bytes`);

  // A familiar scope still applies before the view.
  const scopedCounts = await get("?familiarId=sage&view=counts");
  assert.deepEqual(scopedCounts.json, { ok: true, total: 1, counts: { sage: 1 } });
  const scopedStats = await get("?familiarId=nova&view=stats");
  assert.equal(scopedStats.json.entries.length, 3);
  assert.equal(scopedStats.json.hiddenForeignCount, 1);

  const unknown = await get("?view=everything");
  assert.equal(unknown.status, 400);
  assert.equal(unknown.json.ok, false);
} finally {
  if (previousHome === undefined) delete process.env.HOME;
  else process.env.HOME = previousHome;
  await rm(home, { recursive: true, force: true });
}

console.log("memory-views-route.test: ok");
