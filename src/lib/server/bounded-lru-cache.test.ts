import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { BoundedLruCache } from "./bounded-lru-cache.ts";

test("BoundedLruCache enforces maxEntries and LRU recency order", () => {
  const cache = new BoundedLruCache<string, string>({ maxEntries: 2 });
  cache.setCached("a", "1", 100);
  cache.setCached("b", "2", 100);
  // Touch "a" so "b" becomes least recently used.
  assert.equal(cache.getCached("a", 101), "1");
  cache.setCached("c", "3", 102);
  assert.equal(cache.size, 2);
  assert.equal(cache.getCached("b", 103), undefined);
  assert.equal(cache.getCached("a", 103), "1");
  assert.equal(cache.getCached("c", 103), "3");
});

test("BoundedLruCache enforces maxBytes, maxEntryBytes, and TTL expiration", () => {
  const cache = new BoundedLruCache<string, string>({
    maxEntries: 100,
    maxBytes: 10,
    maxEntryBytes: 6,
    ttlMs: 50,
    sizeOf: (v) => v.length,
  });

  // Oversized single entry is rejected without corrupting byte accounting.
  assert.equal(cache.setCached("huge", "1234567", 100), false);
  assert.equal(cache.size, 0);
  assert.equal(cache.bytes, 0);

  assert.equal(cache.setCached("k1", "12345", 100), true);
  assert.equal(cache.setCached("k2", "abcde", 100), true);
  assert.equal(cache.bytes, 10);

  // Inserting 4 more bytes evicts oldest ("k1") to stay <= 10 bytes.
  assert.equal(cache.setCached("k3", "zzzz", 110), true);
  assert.equal(cache.getCached("k1", 110), undefined);
  assert.equal(cache.getCached("k2", 110), "abcde");
  assert.equal(cache.bytes, 9);

  // TTL expiry evicts on read and updates bytes accurately.
  assert.equal(cache.getCached("k2", 150), undefined);
  assert.equal(cache.bytes, 4);
  assert.equal(cache.getCached("k3", 159), "zzzz");
  assert.equal(cache.getCached("k3", 160), undefined);
  assert.equal(cache.bytes, 0);
  assert.equal(cache.size, 0);
});

test("searchConversations stays strictly bounded in memory across oversized sets", async () => {
  const home = mkdtempSync(path.join(tmpdir(), "cave-search-bound-"));
  const prevHome = process.env.COVEN_CAVE_HOME;
  process.env.COVEN_CAVE_HOME = home;
  try {
    const convMod = await import(`../cave-conversations.ts?bound=${Date.now()}`);
    const convDir = convMod.CONV_DIR;
    const { mkdirSync } = await import("node:fs");
    mkdirSync(convDir, { recursive: true });

    // Create 60 transcripts (~100 KB projected text each = ~24 MB UTF-16 if unbounded).
    const payload = "alpha ".repeat(16_000);
    for (let i = 0; i < 60; i++) {
      writeFileSync(
        path.join(convDir, `s-${i}.json`),
        JSON.stringify({
          sessionId: `s-${i}`,
          title: `Session ${i}`,
          updatedAt: `2026-12-12T00:00:${String(i).padStart(2, "0")}.000Z`,
          turns: [{ role: "user", text: `${payload} needle-${i}` }],
        }),
      );
    }

    const hits = await convMod.searchConversations("needle-59", { limit: 5 });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].sessionId, "s-59");

    const stats = convMod.getConversationSearchCacheStats();
    assert.ok(
      stats.bytes <= stats.maxBytes,
      `searchCache bytes (${stats.bytes}) exceeded cap (${stats.maxBytes})`,
    );
    assert.ok(
      stats.entries <= stats.maxEntries,
      `searchCache entries (${stats.entries}) exceeded cap (${stats.maxEntries})`,
    );

    convMod.clearConversationListMetadataCache();
    assert.equal(convMod.getConversationSearchCacheStats().entries, 0);
    assert.equal(convMod.getConversationSearchCacheStats().bytes, 0);
  } finally {
    if (prevHome === undefined) delete process.env.COVEN_CAVE_HOME;
    else process.env.COVEN_CAVE_HOME = prevHome;
    rmSync(home, { recursive: true, force: true });
  }
});
