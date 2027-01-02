// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (name) => readFile(new URL(name, import.meta.url), "utf8");
const [bar, pane, overlay] = await Promise.all([read("./browser-bar.tsx"), read("./browser-pane.tsx"), read("../lib/browser-native-overlay.ts")]);

test("the bar names every control and keeps the rest in one menu", () => {
  assert.match(bar, /aria-label="Browser controls"/);
  assert.match(bar, /aria-label="Address bar"/);
  assert.match(bar, /<OverflowMenu ariaLabel="More Browser actions">/);
  assert.match(bar, /aria-label=\{`Close tab: \$\{title\}`\}/);
  assert.match(bar, /aria-expanded=\{trayOpen\} aria-controls=\{trayId\}/);
});

test("open tabs move the page down instead of covering it", () => {
  // A listbox, menu or dialog would make the native page hide itself.
  assert.match(overlay, /NATIVE_WEBVIEW_COVER_SELECTOR\s*=/);
  assert.doesNotMatch(bar, /role="(?:listbox|menu|dialog)"/);
  assert.match(bar, /role="tablist"/);
  assert.ok(pane.indexOf("<BrowserBar") < pane.indexOf('className="browser-page-viewport"'), "the tray sits above the page in the layout");
});

test("the Browser's shortcuts work only from inside it", () => {
  assert.match(pane, /\["k", "l"\]\.includes\(event\.key\.toLowerCase\(\)\)\) return;\s*if \(!paneRef\.current\?\.contains\(event\.target as Node\)\) return;/);
});
