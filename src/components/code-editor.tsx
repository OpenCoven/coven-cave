"use client";

import { useEffect, useMemo, useState } from "react";
import CodeMirror, { EditorView, keymap, type Extension } from "@uiw/react-codemirror";
import { StreamLanguage, syntaxHighlighting, type StreamParser } from "@codemirror/language";
import { caveEditorFocusRing, caveEditorFrame, moodHighlight } from "@/components/code-editor-theme";

// The mood-c palette + editor frame live in code-editor-theme.ts so the same
// theme drives this editor, the MdEditor MARKDOWN mode, and the Milkdown
// Crepe code blocks in MdEditor VISUAL mode.
const appTheme = caveEditorFrame;

export type LanguageName =
  | "ts"
  | "tsx"
  | "js"
  | "jsx"
  | "json"
  | "markdown"
  | "css"
  | "scss"
  | "sass"
  | "html"
  | "python"
  | "rs"
  | "go"
  | "rb"
  | "java"
  | "c"
  | "cpp"
  | "sh"
  | "yaml"
  | "toml"
  | "sql"
  | "swift"
  | "kt"
  | "lua"
  | "php"
  | "xml"
  | "nix";

// File extension → CodeMirror language. Mirrors the extensions the Projects
// file preview already accepts; anything unmapped just edits as plain text.
const EXT_TO_LANG: Record<string, LanguageName> = {
  ts: "ts",
  tsx: "tsx",
  js: "js",
  jsx: "jsx",
  mjs: "js",
  cjs: "js",
  json: "json",
  md: "markdown",
  mdx: "markdown",
  css: "css",
  scss: "scss",
  sass: "sass",
  html: "html",
  py: "python",
  rs: "rs",
  go: "go",
  rb: "rb",
  java: "java",
  c: "c",
  h: "c",
  cpp: "cpp",
  hpp: "cpp",
  cc: "cpp",
  sh: "sh",
  bash: "sh",
  zsh: "sh",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  sql: "sql",
  swift: "swift",
  kt: "kt",
  lua: "lua",
  php: "php",
  xml: "xml",
  svg: "xml",
  nix: "nix",
};

// @codemirror/legacy-modes ships types against @codemirror/streamparser@6.0.0
// while @codemirror/language@6.12.x exposes an identical runtime StreamParser
// with a distinct private `tabSize` field declaration.
function defineLegacyStreamLanguage(parser: unknown): Extension {
  return StreamLanguage.define(parser as StreamParser<unknown>);
}

// Lazy per-language dynamic loaders so opening a file downloads only the
// single CodeMirror grammar it uses instead of @uiw/codemirror-extensions-langs'
// 100+ statically bundled languages.
const LANG_LOADERS: Record<LanguageName, () => Promise<Extension>> = {
  ts: async () => (await import("@codemirror/lang-javascript")).javascript({ typescript: true }),
  tsx: async () => (await import("@codemirror/lang-javascript")).javascript({ jsx: true, typescript: true }),
  js: async () => (await import("@codemirror/lang-javascript")).javascript(),
  jsx: async () => (await import("@codemirror/lang-javascript")).javascript({ jsx: true }),
  json: async () => (await import("@codemirror/lang-json")).json(),
  markdown: async () => (await import("@codemirror/lang-markdown")).markdown(),
  css: async () => (await import("@codemirror/lang-css")).css(),
  scss: async () => (await import("@codemirror/lang-sass")).sass(),
  sass: async () => (await import("@codemirror/lang-sass")).sass({ indented: true }),
  html: async () => (await import("@codemirror/lang-html")).html(),
  python: async () => (await import("@codemirror/lang-python")).python(),
  rs: async () => (await import("@codemirror/lang-rust")).rust(),
  go: async () => (await import("@codemirror/lang-go")).go(),
  rb: async () => defineLegacyStreamLanguage((await import("@codemirror/legacy-modes/mode/ruby")).ruby),
  java: async () => (await import("@codemirror/lang-java")).java(),
  c: async () => (await import("@codemirror/lang-cpp")).cpp(),
  cpp: async () => (await import("@codemirror/lang-cpp")).cpp(),
  sh: async () => defineLegacyStreamLanguage((await import("@codemirror/legacy-modes/mode/shell")).shell),
  yaml: async () => (await import("@codemirror/lang-yaml")).yaml(),
  toml: async () => defineLegacyStreamLanguage((await import("@codemirror/legacy-modes/mode/toml")).toml),
  sql: async () => (await import("@codemirror/lang-sql")).sql(),
  swift: async () => defineLegacyStreamLanguage((await import("@codemirror/legacy-modes/mode/swift")).swift),
  kt: async () => defineLegacyStreamLanguage((await import("@codemirror/legacy-modes/mode/clike")).kotlin),
  lua: async () => defineLegacyStreamLanguage((await import("@codemirror/legacy-modes/mode/lua")).lua),
  php: async () => (await import("@codemirror/lang-php")).php(),
  xml: async () => (await import("@codemirror/lang-xml")).xml(),
  nix: async () => (await import("@replit/codemirror-lang-nix")).nix(),
};

const loadedLanguageCache = new Map<LanguageName, Extension>();

async function loadLanguage(langName: LanguageName): Promise<Extension> {
  const cached = loadedLanguageCache.get(langName);
  if (cached) return cached;
  const ext = await LANG_LOADERS[langName]();
  loadedLanguageCache.set(langName, ext);
  return ext;
}

type Props = {
  value: string;
  /** File name (or path) — its extension selects the language grammar. */
  filename: string;
  onChange: (value: string) => void;
  /** Cmd/Ctrl+S inside the editor. */
  onSave: () => void;
  /** Escape inside the editor. */
  onCancel: () => void;
  /** Called once CodeMirror has created its scrollable view. */
  onReady?: () => void;
  /** Take focus once the view exists (#5795): pressing Edit from the
   *  keyboard left focus on the page, so the next keystrokes went nowhere. */
  autoFocus?: boolean;
};

/**
 * CodeMirror 6 editor used by the Projects file preview's edit mode — real
 * syntax highlighting, line numbers, and editor affordances in place of the
 * plain textarea. Cmd/Ctrl+S saves and Escape cancels via an editor keymap so
 * the shortcuts work with the editor focused.
 */
export function CodeEditor({ value, filename, onChange, onSave, onCancel, onReady, autoFocus = false }: Props) {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const baseName = filename.split("/").pop() || filename;
  const langName = EXT_TO_LANG[ext];

  const [loadedLang, setLoadedLang] = useState<{ name: LanguageName; extension: Extension } | null>(() => {
    if (!langName) return null;
    const cached = loadedLanguageCache.get(langName);
    return cached ? { name: langName, extension: cached } : null;
  });

  useEffect(() => {
    if (!langName) return;
    const cached = loadedLanguageCache.get(langName);
    if (cached) {
      setLoadedLang((prev) => (prev?.name === langName ? prev : { name: langName, extension: cached }));
      return;
    }
    let cancelled = false;
    void loadLanguage(langName)
      .then((extension) => {
        if (!cancelled) setLoadedLang({ name: langName, extension });
      })
      .catch(() => {
        // Fall back to plain text if a grammar chunk fails to load.
      });
    return () => {
      cancelled = true;
    };
  }, [langName]);

  const langExtension = langName && loadedLang?.name === langName ? loadedLang.extension : null;

  const extensions = useMemo<Extension[]>(() => {
    const list: Extension[] = [
      EditorView.lineWrapping,
      syntaxHighlighting(moodHighlight),
      caveEditorFocusRing,
      // The text box is named for its file (#5795): it had no name at all,
      // so a screen reader announced only "edit text".
      EditorView.contentAttributes.of({ "aria-label": `Edit ${baseName}` }),
      // High-precedence so Mod-s / Escape win over default bindings.
      keymap.of([
        { key: "Mod-s", preventDefault: true, run: () => { onSave(); return true; } },
        { key: "Escape", run: () => { onCancel(); return true; } },
      ]),
    ];
    if (langExtension) {
      list.push(langExtension);
    }
    return list;
  }, [baseName, langExtension, onSave, onCancel]);

  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      onCreateEditor={(view) => {
        if (autoFocus) view.focus();
        onReady?.();
      }}
      theme={appTheme}
      height="100%"
      className="cave-code-editor h-full"
      extensions={extensions}
      basicSetup={{
        lineNumbers: true,
        highlightActiveLine: true,
        highlightActiveLineGutter: true,
        foldGutter: false,
        autocompletion: false,
      }}
    />
  );
}
