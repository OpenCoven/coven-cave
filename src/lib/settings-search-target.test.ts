import assert from "node:assert/strict";
import { test } from "node:test";
import { observeSettingsTarget } from "./settings-search-target.ts";

// Stand-ins for the page, with only what the search reads.
const section = (id: string) => ({ id }) as HTMLElement;
const page = (sections: () => HTMLElement[]) => ({ querySelectorAll: sections }) as unknown as HTMLElement;

test("waits for a delayed section, resolves once, and disconnects", () => {
  let notify = () => {};
  let disconnected = 0;
  let target: HTMLElement | null = null;
  let hits = 0;
  const root = page(() => target ? [target] : []);
  const observer = () => ({ observe() {}, disconnect() { disconnected++; } });
  const stop = observeSettingsTarget(root, "settings-group-voice", () => hits++, (cb) => {
    notify = cb;
    return observer();
  });
  assert.equal(hits, 0);
  target = section("settings-group-other");
  notify();
  assert.equal(hits, 0);
  target = section("settings-group-voice");
  notify();
  notify();
  assert.equal(hits, 1);
  assert.equal(disconnected, 1);
  stop();
});

test("cancels a pending search when leaving its section", () => {
  let notify = () => {};
  let hits = 0;
  let target: HTMLElement | null = null;
  const stop = observeSettingsTarget(page(() => target ? [target] : []), "wanted", () => hits++, (cb) => {
    notify = cb;
    return { observe() {}, disconnect() {} };
  });
  stop();
  target = section("wanted");
  notify();
  assert.equal(hits, 0);
});

test("an already mounted target resolves immediately without observing", () => {
  const target = section("wanted");
  let found: HTMLElement | undefined;
  observeSettingsTarget(page(() => [target]), "wanted", el => { found = el; }, () => {
    throw new Error("must not observe an already mounted target");
  });
  assert.equal(found, target);
});
