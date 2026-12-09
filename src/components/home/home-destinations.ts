import { PLAN_REQUEST } from "@/lib/chat-visible-plan";
import type { IconName } from "@/lib/icon";

export type Destination = "chat" | "board" | "plan";

export const DESTINATIONS: { value: Destination; label: string; icon: IconName }[] = [
  { value: "chat", label: "Chat", icon: "ph:chat-circle-dots-bold" },
  { value: "board", label: "Task", icon: "ph:kanban-bold" },
  { value: "plan", label: "Plan", icon: "ph:list-checks-bold" },
];

/**
 * Placeholder copy for the Home composer textarea.
 *
 * Task mode addresses the *selected* familiar by name so the surface never
 * hardcodes a single seed familiar (see #3962). Falls back to neutral copy
 * when no familiar is selected.
 */
export function placeholderFor(
  destination: Destination,
  familiarName: string | null,
): string {
  if (destination === "plan") return "What would you like to plan?";
  if (destination === "chat") {
    return familiarName?.trim() ? `Message ${familiarName.trim()}…` : "Write a message…";
  }
  const who = familiarName?.trim() || "a familiar";
  return `Describe what you want ${who} to complete…`;
}


export function planningPrompt(prompt: string) {
  return [PLAN_REQUEST, prompt].filter(Boolean).join("\n\n");
}
