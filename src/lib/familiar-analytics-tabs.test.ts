import assert from "node:assert/strict";
import test from "node:test";

import { analyticsLanding, analyticsTabUrl } from "./familiar-analytics-tabs.ts";

test("a link opens the tab it names, and an unknown one opens Overview", () => {
  assert.equal(analyticsLanding("?tab=signals", "").tab, "signals");
  assert.equal(analyticsLanding("?tab=runtime", "").tab, "runtime");
  assert.equal(analyticsLanding("?tab=nonsense", "").tab, "overview");
  assert.equal(analyticsLanding("", "").tab, "overview");
});

test("the anchors older links use still reach their panel", () => {
  assert.deepEqual(analyticsLanding("", "#fa-sessions"), { tab: "overview", evidence: "sessions", anchor: "fa-sessions" });
  assert.deepEqual(analyticsLanding("", "#fa-confidence"), { tab: "overview", evidence: null, anchor: "fa-confidence" });
  assert.equal(analyticsLanding("?tab=signals", "#fa-sessions").tab, "overview", "the panel is on Overview, so the anchor wins");
});

test("the address follows the tab and keeps everything else", () => {
  assert.equal(analyticsTabUrl("/a", "", "", "signals"), "/a?tab=signals");
  assert.equal(analyticsTabUrl("/a", "?tab=signals", "", "overview"), "/a");
  assert.equal(analyticsTabUrl("/a", "?from=chat", "", "runtime"), "/a?from=chat&tab=runtime");
  assert.equal(analyticsTabUrl("/a", "", "#fa-sessions", "overview"), "/a#fa-sessions");
  assert.equal(analyticsTabUrl("/a", "", "#fa-sessions", "signals"), "/a?tab=signals", "the panel is not on the other tabs");
});
