/**
 * Browser/bundler stub for the bare `shiki` barrel imported optionally by
 * `@create-markdown/preview`'s unused `shikiPlugin`.
 *
 * Cave highlights code exclusively through `src/lib/shiki-highlighter.ts`
 * (`shiki/core` + `shiki/engine/javascript` + explicit 40-language dynamic map).
 * Aliasing bare `shiki` here prevents Turbopack from emitting all 244 grammars,
 * 65 themes, and the 608 KiB Oniguruma WASM chunk for an unused plugin.
 */
export async function createHighlighter(): Promise<never> {
  throw new Error(
    "Full `shiki` barrel is disabled in this bundle; use `src/lib/shiki-highlighter.ts` (`shiki/core`).",
  );
}
