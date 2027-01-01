import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { readAppPreferences, updateAppPreferences } from "./app-preferences.ts";
import { createReadingPreference } from "./reading-preference.ts";
import { setupPreferenceDom } from "./testing/preference-dom.ts";

const KEY = "cave:reading-width";
type Width = "full" | "medium" | "narrow";
const normalize = (value: unknown): Width => (value === "medium" || value === "narrow" ? value : "full");
const width = createReadingPreference("width", KEY, "full", normalize, (style, value) => {
  if (value === null) style.removeProperty("--width");
  else style.setProperty("--width", value);
}, { full: "66ch", medium: "58ch", narrow: "50ch" });

const savedWidth = () => readAppPreferences().appearance.reading.width;
let dom: ReturnType<typeof setupPreferenceDom>;
beforeEach(() => {
  dom = setupPreferenceDom();
  updateAppPreferences({ appearance: { reading: { width: "full" } } });
});

test("a choice changes the page and is saved to the app's settings", () => {
  width.apply("narrow");
  assert.equal(dom.props.get("--width"), "50ch");
  assert.equal(savedWidth(), "narrow");
});

test("replaying a saved choice updates the page without saving it again", () => {
  width.apply("medium", { persist: false });
  assert.equal(dom.props.get("--width"), "58ch");
  assert.equal(dom.store.get(KEY), "medium");
  assert.equal(savedWidth(), "full");
});

test("an unknown choice falls back to the default look", () => {
  width.apply("narrow");
  // @ts-expect-error a setting saved by a newer version can hold a name this one does not know
  width.apply("enormous");
  assert.equal(dom.props.has("--width"), false);
  assert.equal(savedWidth(), "full");
});
