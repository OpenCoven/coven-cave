// Source contracts for the Workflow builder studio (#6821): what the chat
// pays for, what the opt-in gates, and where the studio's styles load.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

const chatView = [
  read("src/components/chat-view.tsx"),
  read("src/components/chat-view/chat-send-controller.ts"),
  read("src/components/chat-view/chat-transcript.tsx"),
].join("\n");
const bridge = read("src/components/workflow-builder/flow-builder-bridge.ts");
const studio = read("src/components/workflow-builder/workflow-builder-studio.tsx");
const card = read("src/components/workflow-builder/flow-ops-card.tsx");
const workspace = read("src/components/workspace.tsx");
const automations = read("src/components/automations-view.tsx");
const palette = read("src/components/command-palette.tsx");
const lazySurfaces = read("src/components/lazy-surfaces.tsx");
const globals = read("src/app/globals.css");

test("Chat loads the flow-ops card lazily and never the catalog or draft store", () => {
  assert.match(chatView, /dynamic\(\s*\(\) => import\("@\/components\/workflow-builder\/flow-ops-card"\)/);
  assert.doesNotMatch(chatView, /^import [^;]*from "@\/components\/workflow-builder\/flow-ops-card"/m);
  assert.doesNotMatch(chatView, /from "@\/lib\/flow\/(flow-catalog|flow-ops|flow-builder-store|flow-builder-state)"/);
  assert.match(chatView, /from "@\/lib\/flow\/flow-ops-blocks"/);
  // The bridge carries the store's type only.
  assert.match(bridge, /import type \{ FlowBuilderStore \} from "@\/lib\/flow\/flow-builder-store"/);
  assert.doesNotMatch(bridge, /^import \{[^}]*\} from "@\/lib\/flow\//m);
});

test("flow-ops blocks become cards when settled and while streaming", () => {
  assert.match(chatView, /splitSegmentsForUiBlocks\(splitSegmentsForFlowOps\(\[\{ kind: "text", text: protectedQuestions\.text \}\]\)\)/);
  assert.match(chatView, /const streamingFlowOps = pending \? sliceFlowOpsBlocks\(presentedProjection\.visible\) : null;/);
  assert.match(chatView, /visibleText: pending \? streamingVisibleText : visible,/);
});

test("a send carries builder context only inside the studio", () => {
  assert.match(chatView, /const flowBuilder = useFlowBuilderBridge\(\);/);
  assert.match(chatView, /\.\.\.\(flowBuilder \? \{ workflowBuilder: flowBuilder\.contextForSend\(\) \} : \{\}\)/);
  assert.match(studio, /<FlowBuilderBridgeContext\.Provider value=\{store\}>/);
});

test("the studio is a lazy surface with its own stylesheet", () => {
  assert.match(lazySurfaces, /import\("@\/components\/workflow-builder\/workflow-builder-studio"\)/);
  assert.match(studio, /import "@\/styles\/workflow-builder\.css";/);
  assert.match(card, /import "@\/styles\/flow-ops-card\.css";/);
  assert.doesNotMatch(globals, /workflow-builder|flow-ops-card/);
});

test("every entry point honours the opt-in", () => {
  assert.match(workspace, /if \(!readWorkflowBuilderEnabled\(\)\) return;/);
  assert.match(automations, /\{workflowBuilderEnabled && onBuildWorkflow \? \(/);
  assert.match(palette, /workflowBuilderEnabled && \(!q \|\| fz\(workflowLabel\)/);
});

test("the card never saves, runs or activates a workflow", () => {
  assert.doesNotMatch(card, /fetch\(/);
  assert.doesNotMatch(card, /\/api\/flows/);
});
