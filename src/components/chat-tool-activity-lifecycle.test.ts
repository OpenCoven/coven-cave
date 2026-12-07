import assert from "node:assert/strict";
import { test } from "node:test";
import { source, turnRow } from "./chat-view-polish-fixtures.ts";

test("TurnRow keeps ordered tools in stable rows and preserves the legacy activity slots", () => {
  const turnRender = turnRow.match(/function TurnRowImpl[\s\S]*?\n}\n\nfunction ReasoningBlock/)?.[0] ?? "";
  assert.match(
    turnRender,
    /segmentTurn\(\s*presentedProjection\.visible,\s*turn\.tools,\s*\)[\s\S]*?node: <ToolRuns tools=\{segment\.tools\} \/>/,
    "streaming tools retain their chronological positions in the presented response",
  );
  assert.match(
    turnRender,
    /const settledTools = !turn\.pending && turn\.tools\?\.length \? turn\.tools : \[\];\s*const editCards = settledTools\.filter\(isEditCard\);\s*const otherTools = settledTools\.filter\(\(t\) => !isEditCard\(t\)\);/,
    "settled tools partition into grouped activity and visible edit cards",
  );
  assert.match(
    turnRender,
    /\{!timeline && pending\s*\? bubbleSegments\?\.map\([\s\S]*?: null\}[\s\S]*?\{!timeline && !pending && otherTools\.length \? \(\s*<ToolGroup tools=\{otherTools\} \/>/,
    "legacy tool blocks give way to one settled non-edit ToolGroup",
  );
  assert.match(
    turnRender,
    /<StreamingTurnResponse[\s\S]*?activityDetails=\{activityDetails\}[\s\S]*?supplementaryContent=\{supplementaryContent\}/,
    "the shared response owns activity and settled edit-card presentation",
  );
  assert.match(turnRender, /<ChatTurnTimeline entries=\{timeline\} renderTool=\{\(tool\) => <ToolBlock tool=\{tool\} \/>/, "ordered tools retain one stable per-call component");
  assert.match(turnRender, /transcriptContent=\{transcriptContent\}/);
  // Exclusivity, not just existence: the chronology assertion above pins that a
  // <ToolRuns> renders inside the segment map, but a SECOND one anywhere else in
  // the turn would satisfy it and render every tool twice.
  assert.equal(
    turnRender.match(/<ToolRuns\b/g)?.length ?? 0,
    1,
    "TurnRow renders <ToolRuns> exactly once — a second call site double-renders every tool",
  );
  assert.doesNotMatch(
    source,
    /InlineToolRuns|useFocusSafeToolRelocation|data-inline-tool-runs/,
    "obsolete inline relocation components and focus guards are removed",
  );
});

console.log("chat-tool-activity-lifecycle.test.ts: ok");
