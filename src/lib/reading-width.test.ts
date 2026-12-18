// @ts-nocheck
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupPreferenceDom } from "./testing/preference-dom.ts";
import {
  READING_WIDTH_KEY,
  READING_WIDTH_VALUES,
  DEFAULT_READING_WIDTH,
  normalizeReadingWidth,
  readReadingWidth,
  applyReadingWidth,
} from "./reading-width.ts";

test("normalize falls back to default for junk/unknown", () => {
  assert.equal(normalizeReadingWidth("narrow"), "narrow");
  assert.equal(normalizeReadingWidth("huge"), DEFAULT_READING_WIDTH);
  assert.equal(normalizeReadingWidth(undefined), DEFAULT_READING_WIDTH);
});

test("apply(non-default) sets the var to the character-based measure and persists", () => {
  const { store, props } = setupPreferenceDom();
  applyReadingWidth("medium");
  assert.equal(props.get("--cave-reading-width"), READING_WIDTH_VALUES.medium);
  assert.equal(store.get(READING_WIDTH_KEY), "medium");
  assert.equal(readReadingWidth(), "medium");
});

test("apply(default/full) removes the override so .cave-md fills its container", () => {
  const { store, props } = setupPreferenceDom();
  applyReadingWidth("narrow");
  applyReadingWidth("full");
  assert.equal(props.has("--cave-reading-width"), false);
  assert.equal(store.get(READING_WIDTH_KEY), "full");
});

test("read returns default for unknown stored value", () => {
  const { store } = setupPreferenceDom();
  store.set(READING_WIDTH_KEY, "garbage");
  assert.equal(readReadingWidth(), DEFAULT_READING_WIDTH);
});
