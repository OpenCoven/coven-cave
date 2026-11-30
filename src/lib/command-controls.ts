import type { RuntimeModelOption } from "@/lib/runtime-models";
import type { ModelControlValues } from "@/lib/model-control-capabilities";

export type CommandThinkingEffort = "low" | "medium" | "high";
export type CommandResponseSpeed = "fast" | "balanced" | "careful";
export type CommandControlDensity = "full" | "compact";
export type CommandControlSurface = "home" | "chat" | "code" | "quick-chat";

export type CommandControls = {
  thinkingEffort: CommandThinkingEffort;
  responseSpeed: CommandResponseSpeed;
};

export type InitialCommandControls = Partial<CommandControls> & {
  /** Explicitly reviewed mode for a new chat; bound conversations retain theirs. */
  permissionMode?: CommandPermissionMode;
  noProject?: boolean;
  /** Composer Host chip: "local" or a registered ssh host id (see chat-hosts).
   *  Rides the opened chat's first send and seeds its Host chip. */
  runtimeHost?: string;
  /** A model intent staged before a new ChatView owns a server session. */
  modelOverride?: string;
  modelOverrideScope?: "next-message" | "session" | "runtime-default";
  /** Typed selected-model controls picked on Home (Thinking · Speed chips,
   *  #5902). They ride the opened chat's first send and seed its chips; the
   *  send route validates them against the resolved model's capabilities. */
  modelControls?: ModelControlValues;
};

export const COMMAND_CONTROL_DEFAULTS: CommandControls = {
  thinkingEffort: "high",
  responseSpeed: "fast",
};

export const COMMAND_THINKING_OPTIONS: Array<{ value: CommandThinkingEffort; label: string }> = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

export const COMMAND_RESPONSE_SPEED_OPTIONS: Array<{ value: CommandResponseSpeed; label: string }> = [
  { value: "fast", label: "Fast" },
  { value: "balanced", label: "Balanced" },
  { value: "careful", label: "Careful" },
];

// Only the two modes the non-interactive chat bridge can actually enforce via
// the harness's native sandbox flag (coven run --permission full|read-only).
// "Ask first" (interactive approval) is intentionally omitted — the harness runs
// one-shot with no channel to prompt for approval, so it would hang.
export type CommandPermissionMode = "full" | "read";

export const PERMISSION_MODES: { value: CommandPermissionMode; label: string; icon: string }[] = [
  { value: "full", label: "Full access", icon: "ph:shield-warning" },
  { value: "read", label: "Read only", icon: "ph:eye" },
];

export const DEFAULT_PERMISSION_MODE: CommandPermissionMode = "full";

function isThinkingEffort(value: unknown): value is CommandThinkingEffort {
  return COMMAND_THINKING_OPTIONS.some((option) => option.value === value);
}

function isResponseSpeed(value: unknown): value is CommandResponseSpeed {
  return COMMAND_RESPONSE_SPEED_OPTIONS.some((option) => option.value === value);
}

export function normalizeCommandControls(input: Partial<Record<keyof CommandControls, unknown>> | null | undefined): CommandControls {
  return {
    thinkingEffort: isThinkingEffort(input?.thinkingEffort)
      ? input.thinkingEffort
      : COMMAND_CONTROL_DEFAULTS.thinkingEffort,
    responseSpeed: isResponseSpeed(input?.responseSpeed)
      ? input.responseSpeed
      : COMMAND_CONTROL_DEFAULTS.responseSpeed,
  };
}

export function commandControlPayload(controls: CommandControls): {
  reasoningEffort: CommandThinkingEffort;
  responseSpeed: CommandResponseSpeed;
} {
  return {
    reasoningEffort: controls.thinkingEffort,
    responseSpeed: controls.responseSpeed,
  };
}

export function runtimeModelSelectLabel(options: RuntimeModelOption[]): string {
  return options.length === 0 ? "Runtime managed" : "Model";
}
