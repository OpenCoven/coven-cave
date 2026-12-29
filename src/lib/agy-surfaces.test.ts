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

test("each limited surface names itself and why Coven can't run AGY", () => {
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
      `${subject} needs a newer Coven to use the Antigravity CLI. Update Coven, then try again. Chat and board tasks already run on it.`,
    );
    assert.equal(agySurfaceUnavailableMessage(surface, "unsupported"), agySurfaceUnavailableMessage(surface));
    assert.equal(
      agySurfaceUnavailableMessage(surface, "unavailable"),
      `${subject} can't reach the Antigravity CLI through Coven. Check Settings → Antigravity CLI, then try again.`,
    );
  }
});

test("a research mission accepts AGY; the launch decides whether Coven can run it", () => {
  assert.equal((RESEARCH_HARNESS_IDS as readonly string[]).includes("agy"), true);
  const base = {
    familiarId: "vega",
    intent: "Runtime selection contract probe with enough characters.",
    mode: "brief" as const,
    modeSource: "user" as const,
    deliverable: "One sentence.",
    bounds: { wallClockMinutes: 10, maxIterations: 2, sourceTarget: 3, checkpointEvery: 1, stopWhenCostUnavailable: false },
  };
  const accepted = validateCreateResearchMissionInput({ ...base, harness: "agy" });
  assert.equal(accepted.ok, true);
  const unknown = validateCreateResearchMissionInput({ ...base, harness: "nope" });
  assert.match(unknown.ok === false ? unknown.error : "", /^harness must be one of: /);
});

// The surface table on #6856: each daemon or `coven run` surface asks whether
// the installed Coven runs AGY, and refuses before it starts anything when it
// doesn't. Board tasks go straight to native Chat.
test("every daemon surface checks Coven's AGY support before its daemon call or coven run", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
  const workflows = read("../app/api/workflows/run/route.ts");
  assert.match(
    workflows,
    /isAllowedHarness\(binding\.harness\)[\s\S]*?if \(isAgyHarness\(binding\.harness\)\) \{\s*const support = await readCovenAgySupport\(\);\s*if \(support !== "ready"\) \{[\s\S]*?code: AGY_SURFACE_UNAVAILABLE, error: agySurfaceUnavailableMessage\("workflows", support\)[\s\S]*?status: 409[\s\S]*?path: "\/api\/v1\/sessions"/,
    "workflows refuse AGY before the daemon session unless Coven runs it",
  );
  const flows = read("./server/flow-executor.ts");
  assert.match(
    flows,
    /if \(!isAllowedHarness\(harness\)\)[\s\S]*?if \(isAgyHarness\(harness\)\) \{\s*const support = await readCovenAgySupport\(\);\s*if \(support !== "ready"\) \{[\s\S]*?code: AGY_SURFACE_UNAVAILABLE,[\s\S]*?agySurfaceUnavailableMessage\(options\.missionId \|\| options\.trustedLocalResearch \? "research" : "flows", support\)[\s\S]*?status: 409[\s\S]*?path: "\/api\/v1\/sessions"/,
    "flows and research missions refuse AGY before the daemon session unless Coven runs it",
  );
  assert.match(read("../app/api/flows/run/route.ts"), /\.\.\.\(result\.code \? \{ code: result\.code \} : \{\}\)/, "the flows route forwards the refusal code");
  const enhance = read("../app/api/board/[id]/enhance/route.ts");
  assert.match(
    enhance,
    /if \(isAgyHarness\(binding\.harness\)\) \{\s*const support = await \(deps\.covenAgySupport \?\? readCovenAgySupport\)\(\);\s*if \(support !== "ready"\) \{[\s\S]*?agySurfaceUnavailableMessage\("enhance", support\)[\s\S]*?status: 501[\s\S]*?"run",\s*binding\.harness/,
    "Enhance refuses AGY before coven run unless Coven runs it",
  );
  assert.match(
    read("../components/board-inspector/board-inspector-enhance.tsx"),
    /result\.code === AGY_SURFACE_UNAVAILABLE && result\.error\s*\? result\.error/,
    "the inspector shows the refusal's own copy instead of a generic retry",
  );
  assert.match(
    read("../app/api/board/enrich-steps/route.ts"),
    /!isTrustedChatHarness\(binding\.harness\)\s*\|\| \(isAgyHarness\(binding\.harness\) && \(await readCovenAgySupport\(\)\) !== "ready"\)\s*\) \{\s*push\(\{\s*kind: "skip",[\s\S]*?reason: `harness:\$\{binding\.harness\}`/,
    "step suggestions skip AGY tasks unless Coven runs it",
  );
  assert.match(
    read("../app/api/chat/rewrite/route.ts"),
    /if \(isAgyHarness\(binding\.harness\)\) \{\s*const support = await readCovenAgySupport\(\);\s*if \(support !== "ready"\) \{[\s\S]*?agySurfaceUnavailableMessage\("rewrite", support\)[\s\S]*?status: 501[\s\S]*?runCovenOneShot\(/,
    "Rewrite answers 501, which hides the control, unless Coven runs AGY",
  );
  assert.match(
    read("../app/api/board/[id]/chat/route.ts"),
    /if \(binding\.harness === "agy"\) \{\s*if \(isSshRuntime\(binding\.runtime\)\)[\s\S]*?status: 409[\s\S]*?return reserveNativeChatTask\(\);\s*\}[\s\S]*?path: "\/api\/v1\/sessions"/,
    "board tasks run AGY on native Chat, never a daemon session",
  );
});
