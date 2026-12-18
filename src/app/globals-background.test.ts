// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const globals = await readFile(new URL("./globals.css", import.meta.url), "utf8");

const covenRoot = globals.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";

assert.match(covenRoot, /--background:\s*#121212;/);
assert.match(covenRoot, /--card:\s*#191919;/);
assert.match(covenRoot, /--popover:\s*#1e1e1e;/);
assert.match(covenRoot, /--secondary:\s*#212121;/);
assert.match(covenRoot, /--muted:\s*#212121;/);
assert.match(covenRoot, /--accent:\s*#212121;/);
assert.match(covenRoot, /--bg-panel:\s*#191919;/);
assert.match(covenRoot, /--bg-elevated:\s*#212121;/);
assert.match(covenRoot, /--bg-hover:\s*#2c2c2c;/);

assert.match(
  globals,
  /--bg-base:\s*var\(--background\);/,
  "Base shell surfaces should inherit the default background token",
);
