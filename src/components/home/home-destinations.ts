import type { IconName } from "@/lib/icon";
import { isOmnigentHostOptionId } from "@/lib/omnigent/ids";

export type Destination = "chat" | "board" | "plan";

export const DESTINATIONS: { value: Destination; label: string; icon: IconName }[] = [
  { value: "chat", label: "Chat", icon: "ph:chat-circle-dots-bold" },
  { value: "board", label: "Task", icon: "ph:kanban-bold" },
  { value: "plan", label: "Plan", icon: "ph:list-checks-bold" },
];

export function homeSubmitLabel(destination: Destination, runtimeHost: string | null, prompt: string) {
  if (destination === "board") return "Create task";
  if (destination === "plan") return "Draft plan";
  if (runtimeHost && prompt.trim() && isOmnigentHostOptionId(runtimeHost)) return "Start Omnigent run";
  return "Send message";
}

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
  return ["Draft a step-by-step plan for the request below. Identify any open questions and how to verify the result. Stop after presenting the plan.", prompt].filter(Boolean).join("\n\n");
}
