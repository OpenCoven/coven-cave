// @ts-nocheck
import { readChatViewSource } from "./chat-view/chat-view-source.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");

const source = [
  readChatViewSource(),
  read("./chat-view/chat-composer-dock.tsx"),
].join("\n");
const css = read("../styles/cave-composer.css");
const transcriptCss = read("../styles/cave-chat/transcript.css");
const activityCss = read("../styles/cave-chat/activity.css");

assert.match(
  source,
  /const composerResponseSections:[\s\S]*?id:\s*"access"[\s\S]*?label:\s*"Access"[\s\S]*?value:\s*effectivePermissionMode[\s\S]*?value:\s*"read",\s*label:\s*"Explore · read only"[\s\S]*?value:\s*"full",\s*label:\s*"Build · full access"[\s\S]*?setPermissionMode\(value\);\s*setChatAccess\(null\);/,
  "the functional access modes live in the low-profile Response options surface; the menu shows this chat's access and a pick sets the shared default and ends the chat's in-place override (#6445)",
);
assert.doesNotMatch(source, /cave-composer-mode-switch|cave-composer-mode-option/, "access mode should not consume the composer command rail");
assert.match(
  source,
  /variant="destructive"\s+className="cave-composer-stop"[\s\S]*?esc · stop\s+<\/CovenButton>/,
  "streaming uses the reference-style labelled stop control",
);
assert.match(
  source,
  /<EnhanceControl[\s\S]*?className="cave-composer-footer-action focus-ring"[\s\S]*?<Icon name="ph:microphone"[\s\S]*?aria-label=\{planSelected \? "Draft plan" : "Send message"\}/,
  "the right action rail keeps Enhance, microphone, and Send together",
);
assert.match(
  css,
  /\.cave-composer-edge-actions \{[\s\S]*?transform:\s*translateY\(-50%\);/,
  "Tools and Task ride across the input capsule's top border",
);
const toolsHoverMatch = css.match(
  /\.cave-composer-tools-tab:hover:not\(:disabled\) \{([\s\S]*?)\}/,
);
assert.ok(toolsHoverMatch, "expected a dedicated Tools hover treatment");
assert.match(
  toolsHoverMatch[1],
  /background:\s*color-mix\(in oklch, var\(--bg-panel\) 94%, var\(--bg-base\)\);/,
  "the Tools hover state keeps the same opaque panel surface",
);
assert.doesNotMatch(
  toolsHoverMatch[1],
  /transparent/,
  "hovering Tools must not replace its opaque surface with transparency",
);
assert.match(
  css,
  /\.cave-composer-control-row \{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\) auto;/,
  "the command rail gives context the flexible column and actions only their intrinsic width",
);
assert.doesNotMatch(css, /\.cave-composer-mode-switch|\.cave-composer-mode-option/, "retired access switch CSS should stay removed");
assert.match(
  activityCss,
  /--cave-chat-measure:\s*calc\(100% - 2 \* var\(--cave-chat-gutter\)\);/,
  "the transcript's reading measure is the full pane less the spine gutter",
);
assert.doesNotMatch(activityCss, /--cave-composer-measure/, "the retired narrow composer measure stays removed");
assert.match(
  transcriptCss,
  /\.cave-chat-linear \.cave-composer-shell \{[^}]*max-width:\s*var\(--cave-chat-measure\);/,
  "the composer caps at the reading column (#5950)",
);
assert.match(
  transcriptCss,
  /\.cave-chat-linear \.cave-composer-input \{[\s\S]*?min-height:\s*var\(--space-10\);/,
  "desktop Chat uses a compact 40px writing field",
);
assert.match(
  css,
  /\.cave-composer-stop[\s\S]*?width:\s*auto;[\s\S]*?padding-inline:\s*var\(--space-2\);[\s\S]*?font-size:\s*var\(--text-xs\);/,
  "the stop action expands into a readable danger pill while streaming",
);

console.log("chat-composer-command-capsule.test.ts OK");
