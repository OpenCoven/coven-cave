// @ts-nocheck
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const toast = readFileSync(new URL("./ui/settings-save-toast.tsx", import.meta.url), "utf8");
const toastStyles = readFileSync(new URL("../styles/globals/shared-pickers-and-toasts.css", import.meta.url), "utf8");
const shell = readFileSync(new URL("./settings-shell.tsx", import.meta.url), "utf8");
const familiarSettings = readFileSync(new URL("./familiar-tab-settings.tsx", import.meta.url), "utf8");
const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
const identity = readFileSync(new URL("./familiar-studio-identity-tab.tsx", import.meta.url), "utf8");
const brain = readFileSync(new URL("./familiar-studio-brain-tab.tsx", import.meta.url), "utf8");
const chat = readFileSync(new URL("./chat-settings-view.tsx", import.meta.url), "utf8");
const look = readFileSync(new URL("./familiar-studio-look-tab.tsx", import.meta.url), "utf8");
const voice = readFileSync(new URL("./voice-provider-settings.tsx", import.meta.url), "utf8");
const fonts = readFileSync(new URL("./settings-fonts.tsx", import.meta.url), "utf8");
const backdrop = readFileSync(new URL("./backdrop-settings.tsx", import.meta.url), "utf8");

assert.match(toast, /role="status"/, "saved feedback is announced politely");
assert.match(toast, /aria-label="Dismiss saved notification"/, "saved feedback can be dismissed");
assert.match(
  toastStyles,
  /\.ui-save-toast\s*\{\s*bottom:/,
  "saved feedback uses a distinct slot from destructive undo feedback",
);

assert.equal(
  (layout.match(/<SettingsSaveToast \/>/g) ?? []).length,
  1,
  "the app has exactly one global saved-feedback host",
);
assert.doesNotMatch(shell, /<SettingsSaveToast \/>/, "app Settings does not create a duplicate host");
assert.doesNotMatch(familiarSettings, /<SettingsSaveToast \/>/, "Familiar Settings does not create a duplicate host");

// #7112: one Save for the whole form, shown only while something changed.
assert.match(identity, /\{edited\.length > 0 \? \([\s\S]*?type="submit"[\s\S]*?>Save changes</, "the identity form offers Save only for real edits");
assert.doesNotMatch(identity, /onBlur/, "identity drafts do not save implicitly on blur");
assert.match(identity, /if \(edited\.length === 0\) return;/, "an unchanged form does not claim a save");
assert.match(identity, /if \(next === saved\(key\)\) continue;/, "a field typed back to its saved value is not written");
assert.match(identity, /if \(changed\.length > 0\) showSettingsSavedToast\(/, "a save that wrote something says so");

assert.match(brain, /showSettingsSavedToast\(\)/, "familiar auto-saves show visible feedback");
assert.match(
  chat,
  /const persistPolicy = useCallback\([\s\S]*?if \(!json\.ok\) throw new Error[^\n]*\n\s*setSaveState\("idle"\);\s*showSettingsSavedToast\(\)/,
  "the shared chat policy save announces a successful write",
);
assert.match(chat, /persistPolicy\(\{ chatAutoArchive: patch \}/, "chat auto-archive uses the shared save");
assert.match(chat, /persistPolicy\(\{ chatAutoRename: patch \}/, "chat auto-rename uses the shared save");
assert.ok(
  (look.match(/showSettingsSavedToast\(\)/g) ?? []).length >= 3
    && (look.match(/showSettingsSavedAfterPreferencesFlush\(\)/g) ?? []).length >= 1,
  "familiar appearance auto-saves show visible feedback",
);
assert.match(
  voice,
  /showSettingsSavedAfterPreferencesFlush\(\)/,
  "voice preferences report success only after canonical persistence",
);
assert.ok(
  (fonts.match(/showSettingsSavedAfterPreferencesFlush\(\)/g) ?? []).length >= 9,
  "typography auto-saves show visible feedback",
);
assert.ok(
  (backdrop.match(/showSettingsSavedAfterPreferencesFlush\(/g) ?? []).length >= 7,
  "backdrop auto-saves show visible feedback",
);
assert.match(
  shell,
  /void showSettingsSavedAfterPreferencesFlush\(\)/,
  "canonical appearance preferences report success only after persistence",
);

console.log("settings-save-feedback.test.ts: ok");
