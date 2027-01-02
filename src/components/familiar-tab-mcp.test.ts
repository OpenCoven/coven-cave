// @ts-nocheck
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Familiar tab · Connectors (#7172). What people see and do is covered in
// tests/connectors.spec.ts. These pin what a browser test can't.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const src = read("./familiar-tab-mcp.tsx");
const dialog = read("./connector-dialog.tsx");
const css = read("../styles/familiar-tab-mcp.css");
const dialogCss = read("../styles/connector-dialog.css");

test("each surface owns its stylesheet, with tokens only", () => {
  assert.match(src, /import "@\/styles\/familiar-tab-mcp\.css"/);
  assert.match(dialog, /import "@\/styles\/connector-dialog\.css"/);
  for (const sheet of [css, dialogCss]) assert.doesNotMatch(sheet, /#[0-9a-fA-F]{3,8}\b/, "no hardcoded hex colors");
});

test("the directory shows registry facts only, never an invented description", () => {
  assert.match(src, /fetch\("\/api\/mcp"\)/, "the directory comes from the marketplace registry route");
  assert.doesNotMatch(src, /\bdesc(?:ription)?\b\s*:/, "no description synthesized for an entry");
});

test("the registry route supplies withdrawn reasons and marks changed servers (#7149)", () => {
  const route = read("../app/api/mcp/route.ts");
  assert.match(route, /withdrawn: await withdrawnServers\(\)/);
  assert.match(route, /for \(const server of out\) if \(changed\[server\.id\]\) server\.launchChange = changed\[server\.id\]/);
});

test("a key field is private, and an answer for a closed dialog or another runtime is dropped", () => {
  assert.match(dialog, /type=\{need\.secret \? "password" : "text"\}/);
  assert.match(dialog, /if \(session\.current !== mine\) return;/);
  assert.match(src, /if \(harness\.current !== harnessId\) return;/);
});

test("copying says when it failed, instead of claiming it worked", () => {
  assert.match(dialog, /catch \{\s*ok = false;\s*\}[\s\S]{0,80}setCopied\(ok \? "yes" : "failed"\)/);
});
