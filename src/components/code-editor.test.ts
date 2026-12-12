// @ts-nocheck
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// CodeMirror editor for the Projects file preview edit mode (replaces the
// plain textarea with real syntax highlighting + line numbers).

const editor = await readFile(new URL("./code-editor.tsx", import.meta.url), "utf8");
const railPreview = await readFile(new URL("./rail-file-preview.tsx", import.meta.url), "utf8");
const pkg = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));

// Deps are present and pinned exact (dependency-policy guards the pinning).
assert.ok(pkg.dependencies["@uiw/react-codemirror"], "react-codemirror dep present");
assert.ok(pkg.dependencies["@codemirror/lang-javascript"], "lazy codemirror lang deps present");
assert.equal(
  Object.hasOwn(pkg.dependencies, "@uiw/codemirror-extensions-langs"),
  false,
  "eager 100+ language bundle @uiw/codemirror-extensions-langs is removed",
);
assert.match(pkg.dependencies["@uiw/react-codemirror"], /^\d+\.\d+\.\d+$/, "react-codemirror pinned exact");

// Editor selects a grammar by file extension and falls back to plain text.
assert.match(editor, /EXT_TO_LANG: Record<string, LanguageName>/, "extension → language map exists");
assert.match(editor, /ts: "ts"[\s\S]*?tsx: "tsx"[\s\S]*?py: "python"[\s\S]*?rs: "rs"/, "common extensions map to valid grammar names");
assert.match(editor, /loadLanguage\(langName\)/, "the language extension is loaded for the file");

// Save / cancel keymap works with the editor focused.
assert.match(
  editor,
  /key: "Mod-s", preventDefault: true, run: \(\) => \{ onSave\(\); return true; \}/,
  "Cmd/Ctrl+S saves from inside the editor",
);
assert.match(editor, /key: "Escape", run: \(\) => \{ onCancel\(\); return true; \}/, "Escape cancels from inside the editor");

// Syntax colors come from the SAME palette as read mode (Shiki mood-c-dark).
// Without an explicit HighlightStyle, CodeMirror falls back to its default
// syntax palette, which is designed for LIGHT backgrounds (#a11 strings,
// #940 comments) — unreadable on the dark --code-surface. The palette +
// editor frame now live in code-editor-theme.ts, shared with the MdEditor
// (MARKDOWN mode + Milkdown Crepe code blocks).
const theme = await readFile(new URL("./code-editor-theme.ts", import.meta.url), "utf8");
assert.ok(pkg.dependencies["@codemirror/language"], "@codemirror/language dep present for HighlightStyle");
assert.ok(pkg.dependencies["@lezer/highlight"], "@lezer/highlight dep present for lezer tags");
assert.match(
  theme,
  /import \{ HighlightStyle, syntaxHighlighting \} from "@codemirror\/language"/,
  "theme module imports HighlightStyle/syntaxHighlighting",
);
assert.match(
  theme,
  /import moodCTheme from "@\/styles\/shiki\/mood-c-dark\.json"/,
  "syntax palette single source of truth is the shiki mood-c-dark theme json",
);
assert.match(theme, /export const moodHighlight = HighlightStyle\.define\(/, "a HighlightStyle maps lezer tags to the mood-c palette");
assert.match(theme, /syntaxHighlighting\(moodHighlight\)/, "the highlight style ships in the combined theme extension");
assert.match(editor, /syntaxHighlighting\(moodHighlight\)/, "the editor installs the shared highlight style");
// The JSON import is a shared module singleton, and Shiki normalizes themes
// IN PLACE (prepends a scope-less global tokenColors entry). moodColor must
// skip scope-less entries instead of crashing every editor surface loaded
// after a chat code block rendered, and the app-wide Shiki singleton
// (lib/shiki-highlighter, used by message-bubble + gh-diff-view) must hand
// Shiki a clone, never the module instance (cave-h1hi).
assert.match(
  theme,
  /const scopes = Array\.isArray\(tc\.scope\) \? tc\.scope : typeof tc\.scope === "string" \? \[tc\.scope\] : \[\]/,
  "moodColor guards scope-less tokenColors entries (valid TextMate globals; Shiki injects one)",
);
const highlighterSource = await readFile(new URL("../lib/shiki-highlighter.ts", import.meta.url), "utf8");
assert.match(
  highlighterSource,
  /themes: \[structuredClone\(moodCTheme\)/,
  "Shiki receives a clone of the theme, never the shared JSON module instance",
);
const bubbleSource = await readFile(new URL("./message-bubble.tsx", import.meta.url), "utf8");
assert.match(
  bubbleSource,
  /import \{ getShikiHighlighter \} from "@\/lib\/shiki-highlighter"/,
  "message-bubble colors code through the shared app-wide Shiki singleton",
);
assert.doesNotMatch(
  bubbleSource,
  /createHighlighter\(/,
  "message-bubble must not create its own Shiki instance (the shared singleton owns the clone fix)",
);
// The code surface stays dark in EVERY app theme (light modes included), so
// editor text/gutter inks must be fixed mood-c inks, not theme text tokens
// (--text-primary is a dark ink in light themes → dark-on-dark).
assert.doesNotMatch(theme, /color: "var\(--text-primary\)"/, "editor ink must not ride theme text tokens on the fixed-dark code surface");
assert.doesNotMatch(theme, /color: "var\(--text-muted\)"/, "gutter ink must not ride theme text tokens on the fixed-dark code surface");

// Editor chrome is themed to the app's CSS tokens (not the generic dark theme).
assert.match(theme, /export const caveEditorFrame = EditorView\.theme\(/, "a CodeMirror theme is defined from app tokens");
assert.match(theme, /backgroundColor: "var\(--code-surface\)"/, "editor background matches the read code surface via --code-surface");
assert.match(theme, /caretColor: "var\(--accent-presence\)"/, "caret uses the app accent token");
assert.match(editor, /from "@\/components\/code-editor-theme"/, "the editor consumes the shared theme module");
assert.match(editor, /theme=\{appTheme\}/, "the editor uses the app theme");

// The rail file preview (the app's live file viewer) uses CodeEditor in edit
// mode via next/dynamic so read/diff mode stays CodeMirror-free.
assert.match(railPreview, /import\("@\/components\/code-editor"\)\.then\(\(m\) => m\.CodeEditor\)/, "rail file preview lazy-loads CodeEditor");
assert.match(railPreview, /const saveEdit = useCallback/, "rail file preview wires a save handler for the editor");
assert.doesNotMatch(railPreview, /<textarea[\s\S]*?value=\{editValue\}/, "the plain edit textarea is replaced");

console.log("code-editor.test.ts: ok");
