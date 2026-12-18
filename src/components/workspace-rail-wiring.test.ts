// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const chat = await readFile(new URL("./chat-surface.tsx", import.meta.url), "utf8");
const task = await readFile(new URL("./task-work-cockpit.tsx", import.meta.url), "utf8");
const controller = await readFile(new URL("../lib/use-workspace-rail-controller.ts", import.meta.url), "utf8");

assert.match(chat, /useWorkspaceRailController\(\{/);
assert.match(task, /useWorkspaceRailController\(\{/);
assert.match(controller, /useCodeRail\(\{/);
assert.match(controller, /projectRoot: effectiveProjectRoot/);
assert.match(controller, /terminalActive: terminalOpened/);
assert.match(controller, /browseActive: browseRootOverride !== null/);
assert.match(controller, /rail\.activeTab === "terminal" && rail\.open[\s\S]*setTerminalOpened\(true\)/);
assert.match(controller, /function stopRailTerminal[\s\S]*invoke\("pty_stop", \{ threadId \}\)/);
assert.match(controller, /function stopRailTerminal[\s\S]*killPtyBridge\(threadId\)/);
assert.match(controller, /setTerminalOpened\(false\)/);
assert.match(controller, /"cave:changes-refresh"/);
assert.match(controller, /fetchChangesSummary\(root, opts\)/);
// One refresh event, one forced read (#5807): the rail names the event as its
// cause, so it joins the read the desk's hook and the changes panel started.
assert.match(controller, /const refresh = \(event: Event\) => void load\(\{ force: true, cause: event \}\);/);
assert.match(controller, /useEffect\(\(\) => \{\s*if \(!active\) return;\s*if \(!effectiveProjectRoot\)/,
  "inactive panes neither fetch changes nor subscribe to polling");
assert.match(controller, /\[active, effectiveProjectRoot, sessionRunning\]/,
  "hiding a pane cleans up its refresh subscription and poll");
assert.match(controller, /const effectiveProjectRoot = browseRootOverride \?\? projectRoot/);
assert.match(controller, /setBrowseRootOverride\(null\)/);
assert.match(controller, /useState<number \| null>\(null\)/);
assert.match(controller, /setChangeCount\(httpOk && json\.ok \? changedFileCount\(json\) : null\)/, "the badge counts every changed file, even when the list is cut (#5807)");
// Copilot review on #3601: inactive scopes must never report an open rail.
assert.match(
  controller,
  /const showInline = active && rail\.available && rail\.open && !isMobile && !paneNarrow/,
  "showInline gates on the active flag",
);
assert.match(
  controller,
  /const mobileAvailable = active && \(isMobile \|\| paneNarrow\) && rail\.available/,
  "mobileAvailable gates on the active flag",
);

for (const source of [chat, task]) {
  assert.match(source, /<WorkspaceRail/);
  assert.match(source, /changeCount=\{/);
  assert.match(source, /projectRoot=\{/);
  assert.match(source, /onSelectTab=\{/);
  assert.match(source, /onTogglePin=\{/);
}

assert.match(chat, /sessionId=\{snapshot\.sessionId \?\? null\}/);
// Both cockpit entry paths now share one Group, so the rail takes its session
// from the conversation descriptor. A resumed task still resolves to the
// target session; a bridge-start task falls back to the reserved card id,
// which is what made the rail reachable during the first work session.
assert.match(task, /railSessionId: target\.session\.id/);
assert.match(task, /railSessionId: railSession\?\.id \?\? card\.sessionId \?\? null/);
assert.match(task, /sessionId=\{conversation\.railSessionId\}/);
assert.match(chat, /onCollapse=\{collapseCodeRail\}/);
assert.match(task, /onCollapse=\{\(\) => \{\s*railController\.collapse\(\);\s*requestAnimationFrame\([\s\S]*?workspace-rail-reopen[\s\S]*?\.focus\(/, "closing the task rail returns focus to its reopen control");
assert.match(chat, /rail\.available && !rail\.open/);
assert.match(task, /railController\.rail\.available[\s\S]*!railController\.rail\.open/);

console.log("workspace-rail-wiring.test.ts ok");
