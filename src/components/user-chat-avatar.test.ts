// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const component = readFileSync(new URL("./user-chat-avatar.tsx", import.meta.url), "utf8");
const chat = [
  readFileSync(new URL("./chat-view.tsx", import.meta.url), "utf8"),
  readFileSync(new URL("./chat-view/chat-transcript.tsx", import.meta.url), "utf8"),
].join("\n");
const group = readFileSync(new URL("./group-chat-view.tsx", import.meta.url), "utf8");

assert.match(component, /useUserProfile\(/, "component subscribes to the server profile store");
assert.match(component, /userAvatarUrl\(snapshot\)/, "server avatar URL renders from the profile snapshot");
assert.match(component, /<img[\s\S]*src=\{src\}/, "server image renders inside the chat avatar");
assert.doesNotMatch(component, /type="file"|<input|prepareFamiliarImage|setUserAvatarImage/, "avatar no longer owns inline upload UI");
assert.doesNotMatch(component, /AvatarMigration|avatar-migrate/, "legacy avatar migration hook is retired");
assert.match(component, /name\.slice\(0, 1\)\.toUpperCase\(\)/, "named profiles can fall back to an initial when no server avatar exists");

// cave-ocy8: click = expand, edit = modal footer link — no ambiguity between
// the two actions. The shared AvatarLightbox owns the focus-trap/Esc/backdrop
// dismiss, and the operator's ring classes ride on the trigger button.
assert.match(component, /import \{ AvatarLightbox \} from "\.\/ui\/avatar-lightbox"/, "uses the shared lightbox primitive, not a hand-rolled dialog");
assert.match(
  component,
  /<AvatarLightbox[\s\S]*?src=\{src\}[\s\S]*?category="Profile"[\s\S]*?triggerClassName=\{`ui-touch-reach \$\{className/,
  "the avatar image expands into the shared lightbox, keeping the chat ring styling",
);
assert.match(component, /Edit in Settings →/, "the profile path is preserved as a labeled modal footer action");
assert.match(
  component,
  /window\.location\.assign\("\/settings#profile"\)/,
  "Settings at the Profile section stays reachable — now via the footer action (and the no-image fallback)",
);
assert.match(component, /if \(src\) \{/, "click-to-expand only applies when there is an image to enlarge");
assert.match(
  component,
  /cave-user-chat-avatar ui-touch-reach \$\{className/,
  "the no-image fallback keeps the ring classes on its settings button",
);

assert.match(chat, /import \{ UserChatAvatar \} from "@\/components\/user-chat-avatar"/, "Chat imports the user avatar component");
assert.match(chat, /<UserChatAvatar className="cave-linear-turn-avatar cave-linear-turn-avatar--human"/, "Chat user turns render the clickable user avatar");
assert.match(group, /import \{ UserChatAvatar \} from "@\/components\/user-chat-avatar"/, "Group chat imports the user avatar component");
assert.match(group, /<UserChatAvatar className="cave-group-chat-avatar cave-group-chat-avatar--human"/, "Group user turns render the clickable user avatar");

// The operator photo fills its ring edge-to-edge, so at the familiars' 28px
// it reads a size up from their inset 22px glyphs. The human ring renders at that
// optical 22px (32px on the roomier mobile column), centered on the same axis.
const css = readFileSync(new URL("../styles/cave-chat/transcript.css", import.meta.url), "utf8");
assert.match(
  css,
  /\.cave-linear-turn-avatar--human \{[^}]*width: 22px;[^}]*height: 22px;[^}]*\}/,
  "solo-chat human avatar ring is compact (22px) to match the familiars' inset glyph size",
);
assert.match(
  css,
  /@media \(max-width: 767px\) \{[\s\S]*\.cave-linear-turn-avatar--human \{[^}]*width: 32px;[^}]*height: 32px;[^}]*\}/,
  "mobile keeps the human ring proportionally inset (32px in the 38px column)",
);
assert.match(
  css,
  /\.cave-linear-turn-avatar--human svg \{[^}]*width: 14px;[^}]*height: 14px;[^}]*\}/,
  "the ph:user fallback glyph scales down to the compact ring",
);

console.log("user-chat-avatar.test.ts: ok");
