// The speeds a runtime lists for a model (#7104). Kept apart from chat-speed so
// model discovery and the capability contract can both use it.

/** One speed as the runtime names it: Codex's `serviceTiers` entry. */
export type RuntimeSpeed = { id: string; name: string; description?: string };

/** What sending no speed means. Cave's own word, never a runtime's id. */
export const STANDARD_SPEED = "standard";

/** Claude Code's fast mode, for each model Claude lists it for. Its id isn't
 * "fast": older Claude chats saved that word for a thinking level. */
export const CLAUDE_FAST_SPEED: RuntimeSpeed = { id: "fast-mode", name: "Fast" };

const SPEED_ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

const cleanLine = (value: unknown, max: number): string | null => {
  if (typeof value !== "string" || CONTROL_CHARS_RE.test(value)) return null;
  const line = value.trim();
  return line && line.length <= max ? line : null;
};

/** Keep only well-formed speeds from an untrusted list, once each. The runtime's
 * own standard entry is dropped: Cave offers Standard itself. Undefined for a
 * non-list. */
export function cleanRuntimeSpeeds(value: unknown): RuntimeSpeed[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const speeds = new Map<string, RuntimeSpeed>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const { id, name, description } = entry as Record<string, unknown>;
    if (typeof id !== "string" || !SPEED_ID_RE.test(id) || id === "default" || id === STANDARD_SPEED || speeds.has(id)) continue;
    const label = cleanLine(name, 40);
    if (!label) continue;
    const detail = cleanLine(description, 160);
    speeds.set(id, { id, name: label, ...(detail ? { description: detail } : {}) });
    if (speeds.size === 8) break;
  }
  return [...speeds.values()];
}
