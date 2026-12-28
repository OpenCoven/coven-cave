// What speed a Claude reply that asked for Fast really ran at (#7104).
//
// Claude Code reports `fast_mode_state: "on"` even when it replied at standard
// speed, for example with no usage credits left (captured from 2.1.358 on
// 2026-12-26). Each reply's `usage.speed` says how it ran, so only that decides.

export type ClaudeFastResult = {
  served: "fast" | "partly" | "standard";
  /** Why it wasn't fast throughout, when Claude says. */
  reason?: "credits" | "cooldown" | "off";
};

type Frame = {
  type?: unknown;
  subtype?: unknown;
  key?: unknown;
  parent_tool_use_id?: unknown;
  fast_mode_state?: unknown;
  usage?: { speed?: unknown } | null;
  message?: { usage?: { speed?: unknown } | null } | null;
};

/** Reads one turn's stream frames. */
export function claudeFastTracker() {
  const speeds = new Set<"fast" | "standard">();
  let resultSpeed: unknown;
  let state: unknown;
  let outOfCredits = false;
  const isSpeed = (speed: unknown): speed is "fast" | "standard" => speed === "fast" || speed === "standard";
  return {
    observe(value: unknown): void {
      if (!value || typeof value !== "object") return;
      const frame = value as Frame;
      if (frame.type === "assistant" && !frame.parent_tool_use_id) {
        const speed = frame.message?.usage?.speed;
        if (isSpeed(speed)) speeds.add(speed);
      } else if (frame.type === "system" && frame.subtype === "notification") {
        if (frame.key === "fast-mode-overage-rejected") outOfCredits = true;
      } else if (frame.type === "result") {
        resultSpeed = frame.usage?.speed;
        state = frame.fast_mode_state;
      }
    },
    /** Undefined when Claude reported no speed: that is not known, not fast. */
    result(): ClaudeFastResult | undefined {
      const ran = speeds.size ? speeds : new Set(isSpeed(resultSpeed) ? [resultSpeed] : []);
      if (!ran.size) return undefined;
      if (!ran.has("standard")) return { served: "fast" };
      const reason = outOfCredits ? "credits" : state === "cooldown" || state === "off" ? state : undefined;
      return { served: ran.has("fast") ? "partly" : "standard", ...(reason ? { reason } : {}) };
    },
  };
}

/** Keep only a well-formed result from saved chat data. */
export function cleanClaudeFastResult(value: unknown): ClaudeFastResult | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { served, reason } = value as Record<string, unknown>;
  if (served !== "fast" && served !== "partly" && served !== "standard") return undefined;
  return {
    served,
    ...(reason === "credits" || reason === "cooldown" || reason === "off" ? { reason } : {}),
  };
}
