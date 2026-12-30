// @ts-nocheck
import { readChatViewSource } from "./chat-view/chat-view-source.ts";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const chatView = [
  readChatViewSource(),
  await readFile(new URL("./chat-view/chat-view-meta-line.tsx", import.meta.url), "utf8"),
  await readFile(new URL("./chat-view/chat-stream-events.ts", import.meta.url), "utf8"),
].join("\n");
const chip = await readFile(new URL("./chat-usage-chip.tsx", import.meta.url), "utf8");
const route = await readFile(new URL("../app/api/chat/usage/route.ts", import.meta.url), "utf8").catch(() => "");

assert.match(
  chatView,
  /type ChatUsagePlanSnapshot/,
  "ChatView should type the chat usage-plan snapshot it receives from the server",
);

assert.match(
  chatView,
  /(?:fetch|sharedJsonFetch(?:<[^>]*>)?)\(\s*`\/api\/chat\/usage\?\$\{params\.toString\(\)\}`/,
  "ChatView should fetch model-aware chat usage from /api/chat/usage",
);

// #5668: a switch's identical re-runs share one request; a completed reply
// (called with its confirmed model) always asks live.
assert.match(
  chatView,
  /\{ force: modelOverride !== undefined, freshMs: USAGE_PLAN_REUSE_MS \}/,
  "ChatView shares identical usage requests except for an explicit refresh",
);
assert.match(
  chatView,
  /void refreshUsagePlan\(ev\.responseMetadata\?\.confirmedModel \?\? ev\.responseMetadata\?\.model \?\? null\)/,
  "a completed reply refreshes the meter with an explicit model",
);

// #6734 C1: the chip lives in its own file and shows whenever the month has
// usage, limits or not; its text still comes from the shared formatter.
assert.match(
  chip,
  /usagePlanChipLabel\(usagePlan\)/,
  "The usage chip should render its label through the shared formatter",
);
assert.match(
  chatView,
  /import \{ UsagePlanChip \} from "@\/components\/chat-usage-chip"/,
  "ChatView should mount the shared usage chip",
);

assert.match(
  chatView,
  /<UsagePlanChip usagePlan=\{usagePlan\} \/>/,
  "The completed meta line should include the plan usage chip",
);

assert.match(
  route,
  /aggregateTurnUsage/,
  "The usage route should aggregate persisted turn usage instead of inventing counters",
);

assert.match(
  route,
  /days: usageDays\(turns, period\)/,
  "The usage route should report tokens per day for the chip's chart",
);

assert.match(
  route,
  /availability:\s*hasConfiguredLimits/,
  "The usage route should distinguish configured limits from unconfigured local estimates",
);

console.log("chat-usage-plan-ui.test.ts: ok");
