// ---------------------------------------------------------------------------
// shiki-highlighter — the app-wide lazy Shiki singleton (shiki/core + JS engine)
// ---------------------------------------------------------------------------
//
// One highlighter instance (theme + on-demand grammars) shared
// by every surface that colors code: chat code fences (message-bubble.tsx)
// and the GitHub review-thread diff renderer (gh-diff-view.tsx).
//
// Uses `shiki/core` + `shiki/engine/javascript` with an explicit 40-language
// import map matching SHIKI_LANGS so Turbopack emits only the 40 supported
// grammars instead of Shiki's full 244-grammar / 65-theme / Oniguruma WASM
// catalog (~10 MiB / 309 unused chunks in client and Tauri sidecar builds).

import type { HighlighterCore, LanguageInput, ThemeInput } from "shiki/core";
import moodCTheme from "@/styles/shiki/mood-c-dark.json";
import type { ShikiLang } from "@/lib/code-lang";
import { createLanguageHighlighterLoader } from "@/lib/shiki-language-loader";

type LoadableShikiLang = Exclude<ShikiLang, "text">;

// Explicit dynamic import table matching SHIKI_LANGS (excluding grammar-free "text").
// Turbopack statically analyzes each literal specifier into its own lazy chunk.
const SHIKI_LANG_LOADERS: Record<LoadableShikiLang, () => Promise<{ default: LanguageInput }>> = {
  typescript: () => import("shiki/langs/typescript.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  bash: () => import("shiki/langs/bash.mjs"),
  shell: () => import("shiki/langs/shell.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  scss: () => import("shiki/langs/scss.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  dockerfile: () => import("shiki/langs/dockerfile.mjs"),
  graphql: () => import("shiki/langs/graphql.mjs"),
  lua: () => import("shiki/langs/lua.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  scala: () => import("shiki/langs/scala.mjs"),
  zig: () => import("shiki/langs/zig.mjs"),
  elixir: () => import("shiki/langs/elixir.mjs"),
  erlang: () => import("shiki/langs/erlang.mjs"),
  haskell: () => import("shiki/langs/haskell.mjs"),
  ocaml: () => import("shiki/langs/ocaml.mjs"),
  clojure: () => import("shiki/langs/clojure.mjs"),
  fsharp: () => import("shiki/langs/fsharp.mjs"),
  r: () => import("shiki/langs/r.mjs"),
  dart: () => import("shiki/langs/dart.mjs"),
  vue: () => import("shiki/langs/vue.mjs"),
  svelte: () => import("shiki/langs/svelte.mjs"),
};

let highlighterPromise: Promise<HighlighterCore> | null = null;

function loadShikiHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = (async () => {
      const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
        import("shiki/core"),
        import("shiki/engine/javascript"),
      ]);
      return createHighlighterCore({
        // Shiki normalizes themes IN PLACE (e.g. prepends a scope-less global
        // tokenColors entry). The JSON import is a shared module singleton —
        // code-editor-theme.ts reads the same object — so hand Shiki a clone,
        // never the module instance (cave-h1hi).
        themes: [structuredClone(moodCTheme) as unknown as ThemeInput],
        // Loading the complete language catalog here made the first Chat code
        // fence request 41 grammar chunks before any formatted prose painted.
        // The wrapper below adds only the resolved grammar a caller needs.
        langs: [],
        engine: createJavaScriptRegexEngine(),
      });
    })();
  }
  return highlighterPromise;
}

const loadForLanguage = createLanguageHighlighterLoader<
  LoadableShikiLang,
  LanguageInput,
  HighlighterCore
>(loadShikiHighlighter, async (language) => {
  const mod = await SHIKI_LANG_LOADERS[language]();
  return mod.default;
});

export function getShikiHighlighter(language: ShikiLang): Promise<HighlighterCore> {
  // Shiki treats `text` as a grammar-free built-in and intentionally omits it
  // from getLoadedLanguages(), so routing it through the loader would repeat a
  // no-op load for every unknown/plain fence.
  if (language === "text") return loadShikiHighlighter();
  return loadForLanguage(language);
}
