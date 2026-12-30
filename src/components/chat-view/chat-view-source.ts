import { readFileSync } from "node:fs";

const CHAT_VIEW_SOURCE_FILES = [
  "../chat-view.tsx",
  "./chat-view-types.ts",
  "./chat-view-helpers.ts",
  "./use-chat-project-context.ts",
  "./use-chat-transcript-scroll.ts",
  "./use-chat-model-controls.ts",
  "./use-chat-history.ts",
  "./use-chat-find.ts",
  "./use-chat-mentions.ts",
  "./chat-slash-commands.ts",
  "./chat-stream-events.ts",
  "./chat-send-controller.ts",
  "./chat-recovery-actions.ts",
  "./chat-turn-actions.ts",
  "./chat-view-meta-line.tsx",
  "./chat-view-activity.tsx",
  "./chat-view-segment-splitters.tsx",
  "./chat-transcript.tsx",
  "./chat-composer-dock.tsx",
  "./chat-header.tsx",
  "./chat-overlays.tsx",
] as const;

/** Concatenated source of ChatView and its decomposed submodules for static contract tests. */
export function readChatViewSource(): string {
  return CHAT_VIEW_SOURCE_FILES.map((rel) =>
    readFileSync(new URL(rel, import.meta.url), "utf8"),
  ).join("\n");
}
