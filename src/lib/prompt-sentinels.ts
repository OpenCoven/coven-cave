// Markers Cave uses to frame a prompt, and how stored text is kept from forging
// them. Client-safe: no node: imports.

import { escapeRegExp } from "./string-literals.ts";

export const FAMILIAR_CONTRACT_OPEN = "<FAMILIAR_CONTRACT>";
export const FAMILIAR_CONTRACT_CLOSE = "</FAMILIAR_CONTRACT>";

/**
 * Cave's structural prompt markers, split by how aggressively each can be
 * neutralized without mangling legitimate prose.
 *
 * `TAG_SENTINELS` are XML-ish delimiters that essentially never appear in
 * hand-written soul prose, so they are defanged ANYWHERE they occur — a close
 * tag buried mid-line is still a plausible way to try to end the block early.
 *
 * `LINE_START_SENTINELS` are plain English phrases a soul file may legitimately
 * discuss ("my author explained the Coven identity canon: …"), so they are only
 * defanged when they open a line, which is the position that could impersonate
 * host-authored framing. The most dangerous of them by far is the runtime
 * boundary: its granted-roots list is the only thing telling the familiar where
 * it may operate.
 *
 * Kept honest by `familiar-contract-context.test.ts`, which asserts each of
 * these strings still appears in the module that actually emits it. A marker
 * renamed upstream without being renamed here would silently stop being
 * defanged, and that test is what makes it loud.
 */
const TAG_SENTINELS: readonly string[] = [
  FAMILIAR_CONTRACT_OPEN,
  FAMILIAR_CONTRACT_CLOSE,
  "<KNOWLEDGE_VAULT>",
  "</KNOWLEDGE_VAULT>",
  "<PROJECT_SOURCES>",
  "</PROJECT_SOURCES>",
  "<INSTRUCTIONS>",
  "</INSTRUCTIONS>",
];

const LINE_START_SENTINELS: readonly string[] = [
  "Coven identity canon:",
  "Runtime filesystem boundary:",
  "Current user message:",
];

/** Both sets, for tests and callers that need the full inventory. */
export const FORGEABLE_SENTINELS: readonly string[] = [
  ...TAG_SENTINELS,
  ...LINE_START_SENTINELS,
];

const TAG_SENTINEL_PATTERN = new RegExp(TAG_SENTINELS.map(escapeRegExp).join("|"), "g");

/**
 * Neutralize Cave's structural markers inside untrusted prose.
 *
 * Markers are wrapped in backticks rather than deleted. That is deliberate: a
 * defanged line still shows the author exactly what they wrote instead of
 * silently swallowing it, and a backticked marker reads as a quoted mention
 * inside a code span rather than as a live section delimiter.
 */
export function defangContractSentinels(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      // Tags first: once a leading tag is backticked, the line no longer starts
      // with a raw marker, so the line-start pass below can't double-wrap it.
      const tagged = line.replace(TAG_SENTINEL_PATTERN, (marker) => `\`${marker}\``);
      const indent = tagged.slice(0, tagged.length - tagged.trimStart().length);
      const rest = tagged.slice(indent.length);
      const hit = LINE_START_SENTINELS.find((marker) => rest.startsWith(marker));
      if (!hit) return tagged;
      return `${indent}\`${hit}\`${rest.slice(hit.length)}`;
    })
    .join("\n");
}
