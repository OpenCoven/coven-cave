import assert from "node:assert/strict";
import test from "node:test";
import { ModelInventoryCache, positiveLimit } from "./model-inventory-cache.ts";

const until = (expiresAt: number) => ({ expiresAt, models: [] });

test("an entry is served until it expires", () => {
  const cache = new ModelInventoryCache();
  cache.set("a", until(100), 5, 0);
  assert.ok(cache.get("a", 99));
  assert.equal(cache.get("a", 100), undefined);
});

test("a later entry survives when an earlier one expires", () => {
  const cache = new ModelInventoryCache();
  cache.set("long", until(200), 5, 0);
  cache.set("short", until(50), 5, 0);
  assert.equal(cache.get("short", 60), undefined);
  assert.ok(cache.get("long", 199));
  assert.equal(cache.get("long", 200), undefined, "the next expiry is tracked after a clean-up");
});

test("when full, the entry read least recently goes first", () => {
  const cache = new ModelInventoryCache();
  cache.set("a", until(100), 2, 0);
  cache.set("b", until(100), 2, 0);
  cache.get("a", 1);
  cache.set("c", until(100), 2, 1);
  assert.equal(cache.get("b", 2), undefined);
  assert.ok(cache.get("a", 2) && cache.get("c", 2));
  cache.clear();
  assert.equal(cache.get("a", 2), undefined);
});

test("a limit that is not a positive whole number uses the fallback", () => {
  assert.equal(positiveLimit(3, 9), 3);
  for (const value of [undefined, 0, -1, 1.5, NaN, Infinity]) assert.equal(positiveLimit(value, 9), 9);
});
