import assert from "node:assert/strict";
import test from "node:test";
import { AGY_SURFACE_UNAVAILABLE, agySurfaceUnavailableMessage, isAgyHarness } from "./agy-surfaces.ts";
import { COMPATIBILITY_ADAPTERS, canonicalHarnessId } from "./harness-adapters.ts";
import { validateCreateResearchMissionInput, RESEARCH_HARNESS_IDS } from "./research-missions.ts";

test("isAgyHarness agrees with canonicalHarnessId for every adapter id, binary and spelling", () => {
  const names = new Set<string>(["agy", "AGY", " agy ", "Agy", "antigravity", "", "agy-cli"]);
  for (const adapter of COMPATIBILITY_ADAPTERS) {
    names.add(adapter.id);
    names.add(adapter.binary);
    names.add(adapter.id.toUpperCase());
  }
  for (const name of names) {
    assert.equal(isAgyHarness(name), canonicalHarnessId(name) === "agy", name);
  }
  for (const value of [null, undefined, 7, {}]) assert.equal(isAgyHarness(value), false);
});

test("each limited surface names itself and where AGY does run", () => {
  assert.equal(AGY_SURFACE_UNAVAILABLE, "agy_surface_unavailable");
  for (const [surface, subject] of [
    ["workflows", "Workflows"],
    ["flows", "Flows"],
    ["research", "Research missions"],
    ["enhance", "Enhance"],
    ["enrich", "Step suggestions"],
    ["rewrite", "Rewrite"],
  ] as const) {
    assert.equal(
      agySurfaceUnavailableMessage(surface),
      `${subject} can't use the Antigravity CLI yet. It runs in Chat and board tasks only. Choose a familiar on another runtime.`,
    );
  }
});

test("a research mission on AGY is refused in words, not as a list of ids", () => {
  assert.equal((RESEARCH_HARNESS_IDS as readonly string[]).includes("agy"), false);
  const base = {
    familiarId: "vega",
    intent: "Runtime selection contract probe with enough characters.",
    mode: "brief" as const,
    modeSource: "user" as const,
    deliverable: "One sentence.",
    bounds: { wallClockMinutes: 10, maxIterations: 2, sourceTarget: 3, checkpointEvery: 1, stopWhenCostUnavailable: false },
  };
  assert.equal(validateCreateResearchMissionInput(base).ok, true, "the fixture is otherwise valid");
  const refused = validateCreateResearchMissionInput({ ...base, harness: "agy" });
  assert.equal(refused.ok, false);
  assert.equal(refused.ok === false && refused.error, agySurfaceUnavailableMessage("research"));
  const unknown = validateCreateResearchMissionInput({ ...base, harness: "nope" });
  assert.match(unknown.ok === false ? unknown.error : "", /^harness must be one of: /);
});

// The surface table on #6856: each daemon or `coven run` surface refuses AGY
// before it starts anything, and board tasks go straight to native Chat.
test("every limited surface checks for AGY before its daemon call or coven run", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
  const workflows = read("../app/api/workflows/run/route.ts");
  assert.match(
    workflows,
    /isAllowedHarness\(binding\.harness\)[\s\S]*?if \(isAgyHarness\(binding\.harness\)\) \{[\s\S]*?code: AGY_SURFACE_UNAVAILABLE, error: agySurfaceUnavailableMessage\("workflows"\)[\s\S]*?status: 409[\s\S]*?path: "\/api\/v1\/sessions"/,
    "workflows refuse AGY before the daemon session",
  );
  const flows = read("./server/flow-executor.ts");
  assert.match(
    flows,
    /if \(!isAllowedHarness\(harness\)\)[\s\S]*?if \(isAgyHarness\(harness\)\) \{[\s\S]*?code: AGY_SURFACE_UNAVAILABLE,[\s\S]*?agySurfaceUnavailableMessage\(options\.missionId \|\| options\.trustedLocalResearch \? "research" : "flows"\)[\s\S]*?status: 409[\s\S]*?path: "\/api\/v1\/sessions"/,
    "flows and research missions refuse AGY before the daemon session",
  );
  assert.match(read("../app/api/flows/run/route.ts"), /\.\.\.\(result\.code \? \{ code: result\.code \} : \{\}\)/, "the flows route forwards the refusal code");
  const enhance = read("../app/api/board/[id]/enhance/route.ts");
  assert.match(
    enhance,
    /if \(isAgyHarness\(binding\.harness\)\) \{[\s\S]*?agySurfaceUnavailableMessage\("enhance"\)[\s\S]*?status: 501[\s\S]*?"run",\s*binding\.harness/,
    "Enhance refuses AGY before coven run",
  );
  assert.match(
    read("../components/board-inspector.tsx"),
    /body\?\.code === AGY_SURFACE_UNAVAILABLE && body\.error\s*\? body\.error/,
    "the inspector shows the refusal's own copy instead of a generic retry",
  );
  assert.match(
    read("../app/api/board/enrich-steps/route.ts"),
    /if \(!isTrustedChatHarness\(binding\.harness\) \|\| isAgyHarness\(binding\.harness\)\) \{\s*push\(\{\s*kind: "skip",[\s\S]*?reason: `harness:\$\{binding\.harness\}`/,
    "step suggestions skip AGY tasks before coven run",
  );
  assert.match(
    read("../app/api/chat/rewrite/route.ts"),
    /if \(isAgyHarness\(binding\.harness\)\) \{[\s\S]*?agySurfaceUnavailableMessage\("rewrite"\)[\s\S]*?status: 501[\s\S]*?runCovenOneShot\(/,
    "Rewrite answers 501, which hides the control, before coven run",
  );
  assert.match(
    read("../app/api/board/[id]/chat/route.ts"),
    /if \(binding\.harness === "agy"\) \{\s*if \(isSshRuntime\(binding\.runtime\)\)[\s\S]*?status: 409[\s\S]*?return reserveNativeChatTask\(\);\s*\}[\s\S]*?path: "\/api\/v1\/sessions"/,
    "board tasks run AGY on native Chat, never a daemon session",
  );
});
