// @ts-nocheck
import { readFileSync } from "node:fs";

export const source = [
  readFileSync(new URL("./chat-view/chat-view-helpers.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view-error-strip.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view-mobile-chrome.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view-tool-blocks.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-view-meta-line.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-view-activity.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-view-segment-splitters.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-transcript.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-slash-commands.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-stream-events.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-send-controller.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-recovery-actions.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/use-chat-transcript-scroll.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/use-chat-model-controls.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/use-chat-history.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/use-chat-find.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/use-chat-mentions.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/use-chat-project-context.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-turn-actions.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-view-types.ts", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-header.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-composer-dock.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-overlays.tsx", import.meta.url), "utf8"),
].join("\n");
export const toolRunDisclosureSource = readFileSync(
  new URL("./chat-tool-run-disclosure.ts", import.meta.url),
  "utf8",
);
export const sessionHeader = readFileSync(new URL("./chat-session-header.tsx", import.meta.url), "utf8");
export const menuModel = readFileSync(new URL("../lib/chat-session-menu-model.ts", import.meta.url), "utf8");
export const attachmentCards = readFileSync(new URL("./chat-attachment-cards.tsx", import.meta.url), "utf8");
export const emptyStateSource = readFileSync(new URL("./chat-empty-state.tsx", import.meta.url), "utf8");
export const activityCss = readFileSync(
  new URL("../styles/cave-chat/activity.css", import.meta.url),
  "utf8",
);
export const styles = [
  "cave-md",
  "cave-composer",
  "chat-list",
  "calendar",
  "cave-chat",
  "cave-chat/bubbles",
  "cave-chat/activity",
  "cave-chat/transcript",
  "cave-chat/auxiliary-surfaces",
  "globals/shell-cards-and-controls",
]
  .map((sheet) => readFileSync(new URL(`../styles/${sheet}.css`, import.meta.url), "utf8"))
  .join("\n");
export const globalsSrc = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
export const splitReasoning = readFileSync(new URL("../lib/chat-reasoning.ts", import.meta.url), "utf8");
export const chatDebugStoreSource = readFileSync(new URL("../lib/chat-debug-store.ts", import.meta.url), "utf8");
export const attachmentsLib = readFileSync(new URL("../lib/chat-attachments.ts", import.meta.url), "utf8");
export const attachStagingHook = readFileSync(new URL("../lib/use-attachment-staging.ts", import.meta.url), "utf8");
export const menusHookSource = readFileSync(new URL("../lib/use-inline-slash-menus.ts", import.meta.url), "utf8");
export const mentionAttachmentSource = readFileSync(
  new URL("../app/api/chat/send/chat-send-attachments.ts", import.meta.url),
  "utf8",
);
export const chatRuntimeSource = readFileSync(
  new URL("../app/api/chat/send/chat-send-runtime.ts", import.meta.url),
  "utf8",
);
export const turnRow = source.match(/function TurnRowImpl[\s\S]*?\n}\n\n(?:export )?type TurnRowProps/)?.[0] ?? "";
