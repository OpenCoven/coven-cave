import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workspace = readFileSync(new URL("./workspace.tsx", import.meta.url), "utf8");
const chatView = [
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-view-segment-splitters.tsx", import.meta.url), "utf8"),
].join("\n");
const chatRouter = readFileSync(new URL("./chat-router.tsx", import.meta.url), "utf8");

test("preview navigation opens Browser as a right split without replacing Chat", () => {
  const callback = workspace.match(
    /const openChatLinkBeside = useCallback\([\s\S]*?\n  }, \[addSplitTarget\]\);/,
  )?.[0] ?? "";
  assert.match(callback, /const previewUrl = url\.trim\(\)/);
  assert.match(callback, /parseSafeHttpUrl\(previewUrl\)/);
  assert.match(workspace, /if \(isRenderablePreviewUrl\(url\)\) openChatLinkBeside\(url\)/);
  assert.match(workspace, /onOpenUrl=\{openChatLinkBeside\}/);
  assert.match(callback, /dismissNavMobile/);
  assert.match(callback, /enqueueBrowserNavigation/);
  assert.match(callback, /activeChatSessionIdRef\.current/);
  assert.match(callback, /setPendingChatAction\(\{ kind: "open"/);
  assert.match(
    callback,
    /normalizeWorkspacePaneRequest\("chat-preview-browser", "browser"\)/,
  );
  assert.match(callback, /addSplitTarget\(target, "right"\)/);
  assert.doesNotMatch(callback, /setMode\(/);
  assert.match(workspace, /onOpenPreview=\{openPreviewBeside\}/);
});

test("settled assistant turns replace preview markers with cards", () => {
  assert.match(chatView, /slicePreviewBlocks\(segment\.text\)/);
  assert.match(chatView, /<ChatPreviewCard/);
  assert.match(chatView, /onOpenPreview=\{onOpenPreview\}/);
});

test("primary and split-pane chats share preview routing", () => {
  assert.equal(chatRouter.match(/onOpenPreview=\{onOpenPreview\}/g)?.length, 2);
});

test("expand opens the current page in Cave without the chat split", () => {
  const pane = readFileSync(new URL("./browser-pane.tsx", import.meta.url), "utf8");
  assert.ok(pane.includes("onOpenDedicated(activeUrl)"));
  assert.match(workspace, /onOpenDedicated=.*instanceId === instanceId[\s\S]{0,100}closeSplit\(\);\s*openUrlInAppBrowser\(url\)/);
});

test("each queued chat navigation selects the Browser tab on narrow hosts", () => {
  const host = readFileSync(new URL("./detail-split-host.tsx", import.meta.url), "utf8");
  assert.ok(workspace.includes('activationRequest: request.pageId === "browser" ? browserNavigationQueue[0]?.id : undefined'));
  assert.ok(host.includes('presentation === "tabs" && destinationId && activationRequest != null'));
  assert.ok(host.includes("setActiveTileId(destinationId)"));
  assert.ok(host.includes("[presentation, destinationId, activationRequest]"));
});
