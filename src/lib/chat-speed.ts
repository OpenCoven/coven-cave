// How fast a chat's replies come (#7104). Speed runs the same model quicker and
// can cost more, so it is a separate choice from thinking: Standard until the
// person picks another, kept per chat, and only what the model lists.

import {
  CLAUDE_FAST_MODE_CONTROL_PARAMETER,
  CODEX_SPEED_CONTROL_PARAMETER,
  isClaudeSpeedWord,
  type ModelControlCapability,
  type ModelControlValues,
} from "./model-control-capabilities.ts";
import { STANDARD_SPEED } from "./runtime-speeds.ts";

export { cleanRuntimeSpeeds, STANDARD_SPEED } from "./runtime-speeds.ts";

export type ChatSpeedValue = {
  value: string;
  label: string;
  /** The runtime's own words. */
  description?: string;
  /** Show the cost before the first use. */
  mayCostMore?: boolean;
  /** What it costs, where that differs from SPEED_COST_NOTE. */
  cost?: string;
};

/** `speed` in GET /api/chat/model-state. Shared with the iPhone app (#7168). */
export type ChatSpeed = {
  label: string;
  defaultValue: typeof STANDARD_SPEED;
  values: ChatSpeedValue[];
};

export type ChatSpeedPick = { value: string; label: string };

/** From Codex's speed page: Fast and Ultrafast "can use more of your plan's
 * allowance or credits". */
export const SPEED_COST_NOTE = "It can use more of your plan’s allowance or credits.";

/** From Claude Code's fast mode page: subscriptions pay for it with usage
 * credits only, and turning it on mid-chat bills the conversation again. */
export const CLAUDE_FAST_COST_NOTE =
  "It costs more. On a Claude plan it’s paid from usage credits, even if your plan has usage left. Turning it on partway through a chat also charges for the conversation so far.";

const STANDARD: ChatSpeedValue = { value: STANDARD_SPEED, label: "Standard" };

export function isSpeedControl(capability: ModelControlCapability): boolean {
  return capability.parameter === CODEX_SPEED_CONTROL_PARAMETER ||
    capability.parameter === CLAUDE_FAST_MODE_CONTROL_PARAMETER;
}

/** The speeds this chat can use, or null when there is only one. */
export function chatSpeedFrom(capabilities: readonly ModelControlCapability[]): ChatSpeed | null {
  const control = capabilities.find(isSpeedControl);
  if (!control?.values.length) return null;
  const cost = control.parameter === CLAUDE_FAST_MODE_CONTROL_PARAMETER ? { cost: CLAUDE_FAST_COST_NOTE } : {};
  return {
    label: "Speed",
    defaultValue: STANDARD_SPEED,
    values: [STANDARD, ...control.values.map((option) => ({ ...option, mayCostMore: true, ...cost }))],
  };
}

/** Read `speed` from the route's answer. Anything malformed is no speed. */
export function parseChatSpeed(json: unknown): ChatSpeed | null {
  const speed = (json as { speed?: { values?: unknown } | null } | null)?.speed;
  if (!Array.isArray(speed?.values)) return null;
  const values = speed.values.filter((option): option is ChatSpeedValue =>
    typeof option?.value === "string" && typeof option.label === "string" && option.value !== STANDARD_SPEED);
  return values.length ? { label: "Speed", defaultValue: STANDARD_SPEED, values: [STANDARD, ...values] } : null;
}

/** The chosen speed, while the model offers it. Null means Standard. */
export function speedPickFor(speed: ChatSpeed | null | undefined, value: string | null | undefined): ChatSpeedValue | null {
  if (!value || value === STANDARD_SPEED) return null;
  return speed?.values.find((option) => option.value === value) ?? null;
}

/** What to say when the model lacks the chosen speed and the chat goes back to
 * Standard. Null while its speeds aren't known yet, or when nothing changes. */
export function speedReset(speed: ChatSpeed | null | undefined, pick: ChatSpeedPick | null): string | null {
  if (speed === undefined || !pick || speedPickFor(speed, pick.value)) return null;
  return `Speed is back to Standard. ${pick.label} isn’t available for this chat’s model right now.`;
}

/** One line on what a speed does, in the runtime's words, and its cost. */
export function speedDetail(option: ChatSpeedValue): string {
  if (option.value === STANDARD_SPEED) return "Replies at the usual speed.";
  const does = option.description
    ? `Codex describes ${option.label} as “${option.description.replace(/\.$/, "")}”.`
    : `Replies at ${option.label} speed.`;
  return option.mayCostMore ? `${does} ${option.cost ?? SPEED_COST_NOTE}` : does;
}

/** The controls to send: the message's own thinking level, but the speed the
 * chat has now, so a retry or a queued message never spends on a speed since
 * turned off. Claude's old speed words were thinking levels, so they stay. */
export function sendSpeedControls(
  controls: ModelControlValues,
  speed: string | null,
  harness: string | null | undefined,
): ModelControlValues {
  const { performance: earlier, ...rest } = controls;
  if (speed) return { ...rest, performance: speed };
  return harness === "claude" && earlier && isClaudeSpeedWord(earlier) ? controls : rest;
}

type SpeedStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function chatSpeedKey(sessionId: string): string {
  return `cave:chat-speed:${sessionId}`;
}

/** The speed picked in this chat, or null for Standard. */
export function readChatSpeed(storage: SpeedStorage | null, sessionId: string | null): ChatSpeedPick | null {
  if (!storage || !sessionId) return null;
  try {
    const saved = JSON.parse(storage.getItem(chatSpeedKey(sessionId)) ?? "null") as Partial<ChatSpeedPick> | null;
    return typeof saved?.value === "string" && saved.value && typeof saved.label === "string"
      ? { value: saved.value, label: saved.label }
      : null;
  } catch {
    return null;
  }
}

export function writeChatSpeed(storage: SpeedStorage | null, sessionId: string, pick: ChatSpeedPick | null): void {
  try {
    if (pick) storage?.setItem(chatSpeedKey(sessionId), JSON.stringify({ value: pick.value, label: pick.label }));
    else storage?.removeItem(chatSpeedKey(sessionId));
  } catch { /* This window keeps the choice when storage is unavailable. */ }
}

const COST_SEEN_KEY = "cave:speed-cost-seen";

function costsSeen(storage: SpeedStorage | null): string[] {
  try {
    const seen: unknown = JSON.parse(storage?.getItem(COST_SEEN_KEY) ?? "[]");
    return Array.isArray(seen) ? seen.filter((value): value is string => typeof value === "string") : [];
  } catch {
    return [];
  }
}

/** Whether the person has agreed to this speed's cost before. */
export function speedCostSeen(storage: SpeedStorage | null, value: string): boolean {
  return costsSeen(storage).includes(value);
}

export function markSpeedCostSeen(storage: SpeedStorage | null, value: string): void {
  try {
    storage?.setItem(COST_SEEN_KEY, JSON.stringify([...new Set([...costsSeen(storage), value])]));
  } catch { /* It asks again next time. */ }
}
