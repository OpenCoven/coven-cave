/**
 * Tests for src/lib/server/sessions-list-cache.ts (cave-53yx): the shared
 * SWR cache behind /api/sessions/list and its mutation invalidation hook.
 *
 * Part 1 — behavior: invalidateSessionsListCache() actually busts a fresh
 * entry so the next get recomputes.
 *
 * Part 2 — wiring pins: the list route uses the shared cache (not a private
 * one), every user-facing session mutator busts the cache after its write,
 * and the sweep-internal batch archivers deliberately do NOT (they run inside
 * the list compute; invalidating there would version-bump the entry away and
 * leave the cache permanently cold).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  invalidateSessionsListCache,
  sessionsListCache,
  type SessionsListResult,
} from "./sessions-list-cache.ts";

// ── behavior: invalidation forces a recompute ────────────────────────────────
{
  const result = (tag: string): SessionsListResult => ({ payload: { ok: true, sessions: [], error: tag } });
  let computes = 0;
  const compute = (tag: string) => async () => {
    computes++;
    return result(tag);
  };

  const first = await sessionsListCache.get("test:cave-53yx", compute("v1"));
  assert.equal(first.payload.error, "v1", "cold get awaits the compute");
  assert.equal(computes, 1);

  const cached = await sessionsListCache.get("test:cave-53yx", compute("v2"));
  assert.equal(cached.payload.error, "v1", "fresh get is served from cache");
  assert.equal(computes, 1, "fresh get does not recompute");

  invalidateSessionsListCache();

  const recomputed = await sessionsListCache.get("test:cave-53yx", compute("v3"));
  assert.equal(
    recomputed.payload.error,
    "v3",
    "get after invalidateSessionsListCache() recomputes instead of serving the stale entry",
  );
  assert.equal(computes, 2);

  invalidateSessionsListCache(); // leave no test entry behind
}

// ── wiring pins ──────────────────────────────────────────────────────────────
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/** Source of a top-level function up to its closing brace. */
function fnBlock(source: string, name: string) {
  const match = new RegExp(`^(?:export )?(?:async )?function ${name}\\b[\\s\\S]*?^}`, "m").exec(source);
  assert.ok(match, `found function ${name}`);
  return match[0];
}

// The list route consumes the SHARED cache; a locally re-created cache would
// silently detach it from the invalidation hook.
{
  const route = read("../../app/api/sessions/list/route.ts");
  assert.match(
    route,
    /import \{\s*sessionsListCache\s*\} from "@\/lib\/server\/sessions-list-cache"/,
    "the list route imports the shared sessions-list cache",
  );
  assert.doesNotMatch(
    route,
    /createSwrCache/,
    "the list route does not create a private cache instance",
  );
  // Cache ownership stayed with the route when the computation moved to
  // @/lib/server/sessions-list (cave-9rwd.1). If it had followed the compute,
  // the mutation-invalidation hook below would still find its import here while
  // the cached callback lived somewhere nothing busts.
  assert.match(
    route,
    /sessionsListCache\.get\(cacheKey, \(\) =>\s*computeSessionsList\(/,
    "the route owns the cache and delegates the cached compute to the shared helper",
  );
  assert.doesNotMatch(
    read("./sessions-list.ts"),
    /sessionsListCache/,
    "the reusable compute helper does not touch the route's cache",
  );
}

// Every user-facing session mutator busts the cache after its state write…
{
  const config = read("../cave-config.ts");
  for (const mutator of [
    "recordOwnedSession",
    "recordSessionFamiliar",
    "setSessionTitle",
    "summonSessionLocal",
    "extendSessionAutoArchiveLocal",
    "autoArchiveReflectedSessionLocal",
  ]) {
    assert.match(
      fnBlock(config, mutator),
      /invalidateSessionsListCache\((?:\[[^\]]*\])?\)/,
      `${mutator} invalidates the sessions-list cache`,
    );
  }

  for (const [mutator, field] of [["archiveSessionLocal", "sessionArchived"], ["sacrificeSessionLocal", "sessionSacrificed"]]) {
    assert.ok(fnBlock(config, mutator).includes(`return markSessionLocally("${field}", sessionId);`));
  }
  assert.match(
    fnBlock(config, "markSessionLocally"),
    /await updateState\([\s\S]*?state\[field\]\[sessionId\] = now;[\s\S]*?invalidateSessionsListCache\(\);/,
    "archive and sacrifice invalidate after writing their respective state",
  );

  for (const [mutator, field] of [["setSessionKeepLocal", "sessionKeep"], ["setSessionPinnedLocal", "sessionPinned"]]) {
    assert.ok(fnBlock(config, mutator).includes(`return setSessionFlag("${field}", sessionId,`));
  }
  assert.match(
    config,
    /async function setSessionFlag\([\s\S]*?await updateState\([\s\S]*?invalidateSessionsListCache\(\);\s*return enabled;/,
    "keep and pin sharing the state write also share cache invalidation",
  );

  // …but the sweep-internal batch archivers must NOT: they run inside the
  // list compute and would leave the cache permanently cold.
  for (const sweep of ["autoArchiveSessionsLocal", "archiveSessionsForMergedPrs"]) {
    assert.doesNotMatch(
      fnBlock(config, sweep),
      /invalidateSessionsListCache\((?:\[[^\]]*\])?\)/,
      `${sweep} is sweep-internal and must not invalidate mid-compute`,
    );
  }
}

// Conversation writes/deletes surface new & removed local chat rows.
{
  const conversations = read("../cave-conversations.ts");
  for (const mutator of ["saveConversation", "deleteConversation"]) {
    assert.match(
      fnBlock(conversations, mutator),
      /invalidateSessionsListCache\((?:\[[^\]]*\])?\)/,
      `${mutator} invalidates the sessions-list cache`,
    );
  }
}

// Daemon-side mutations without a local-state mutator invalidate in-route.
{
  assert.match(
    read("../../app/api/sessions/[id]/kill/route.ts"),
    /invalidateSessionsListCache\((?:\[[^\]]*\])?\)/,
    "the kill route invalidates the sessions-list cache after a successful kill",
  );
  const prune = read("../../app/api/sessions/prune/route.ts");
  assert.match(
    prune,
    /if \(!dryRun && native\.data\.pruned > 0\) invalidateSessionsListCache\(\)/,
    "the daemon prune path invalidates only when sessions were actually pruned",
  );
  assert.match(
    prune,
    /if \(candidates\.length > 0\) invalidateSessionsListCache\(\)/,
    "the client prune path invalidates whenever candidates were attempted — local tombstones land even when the CLI sacrifice fails (cave-sufj)",
  );
}

console.log("sessions-list-cache.test.ts: ok");
