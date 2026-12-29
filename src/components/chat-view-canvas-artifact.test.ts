// @ts-nocheck
// Auto-detect wiring: TurnRow must inject the ChatArtifactViewer for renderable
// code blocks regardless of whether tool activity is shown.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = [
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-view-segment-splitters.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-transcript.tsx", import.meta.url), "utf8"),
].join("\n");

assert.match(src, /import .*ChatArtifactViewer.* from "@\/components\/chat-artifact-viewer"/, "imports the viewer");
assert.match(src, /extractArtifactBlocks/, "uses extractArtifactBlocks to find blocks");
assert.match(src, /function splitTextForArtifacts/, "has the text→segments splitter");
assert.match(src, /<ChatArtifactViewer\b/, "renders the viewer as a block segment");
assert.match(
  src,
  /splitSegmentsForGitHub\(\s*splitSegmentsForArtifacts\(\s*splitSegmentsForApprove\(\s*splitSegmentsForImages\(\s*splitSegmentsForPreviews\(\s*splitSegmentsForSpecs\(splitSegmentsForUiBlocks\(splitSegmentsForFlowOps\(\[\{ kind: "text", text: protectedQuestions\.text \}\]\)\), onOpenUrl\),\s*onOpenPreview,\s*onOpenUrl,\s*\),\s*\),\s*\(text\) => (?:handlersRef\.current\.sendApprovalAnswers|onSendApprovalAnswers)\(turn\.id, text\),\s*approvalDisabledReason,\s*\(text\) => protectedQuestions\.restore\(text, true\),\s*\),\s*artifactCtx,\s*\),\s*onOpenUrl,/,
  "splits workflow changes, specs, previews, image decks, question cards, artifacts, and GitHub cards without crossing an inline block",
);
assert.match(
  src,
  /const preceding = text\.slice\(cursor, b\.index\)\.trim\(\)/,
  "each artifact titles from the prose since the previous block, not the whole message",
);

console.log("chat-view canvas artifact wiring: ok");
