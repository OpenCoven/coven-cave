type LoadableLanguageHighlighter<Grammar> = {
  getLoadedLanguages(): string[];
  loadLanguage(...languages: Grammar[]): Promise<void>;
};

/**
 * Wrap a memoized Shiki factory with per-language loading. The in-flight map
 * prevents concurrent code blocks from requesting the same grammar twice;
 * completed entries leave the map because Shiki itself becomes the durable
 * source of truth through getLoadedLanguages().
 */
export function createLanguageHighlighterLoader<
  Language extends string,
  Grammar = Language,
  Highlighter extends LoadableLanguageHighlighter<Grammar> = LoadableLanguageHighlighter<Grammar>,
>(
  loadHighlighter: () => Promise<Highlighter>,
  resolveGrammar?: (language: Language) => Promise<Grammar>,
): (language: Language) => Promise<Highlighter> {
  const inFlight = new Map<Language, Promise<void>>();

  return async (language: Language) => {
    const highlighter = await loadHighlighter();
    if (highlighter.getLoadedLanguages().includes(language)) return highlighter;

    let languagePromise = inFlight.get(language);
    if (!languagePromise) {
      languagePromise = (async () => {
        const grammar = resolveGrammar
          ? await resolveGrammar(language)
          : (language as unknown as Grammar);
        await highlighter.loadLanguage(grammar);
      })().finally(() => {
        if (inFlight.get(language) === languagePromise) inFlight.delete(language);
      });
      inFlight.set(language, languagePromise);
    }
    await languagePromise;
    return highlighter;
  };
}
