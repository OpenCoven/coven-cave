import { readFileSync } from "node:fs";

const CHAT_SEND_SOURCE_FILES = [
  "./chat-send-admission.ts",
  "./route.ts",
  "./chat-send-argv.ts",
  "./chat-send-stream.ts",
  "./chat-send-helpers.ts",
  "./chat-send-line-parsers.ts",
  "./chat-send-attempt.ts",
  "./chat-send-post-turn.ts",
] as const;

/** Concatenated source of /api/chat/send and its decomposed submodules for static contract tests. */
export function readChatSendRouteSource(): string {
  return CHAT_SEND_SOURCE_FILES.map((rel) =>
    readFileSync(new URL(rel, import.meta.url), "utf8"),
  ).join("\n");
}
