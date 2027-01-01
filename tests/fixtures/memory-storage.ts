/** Browser storage for a test. Pass a map to look at what was saved. */
export function memoryStorage(saved = new Map<string, string>()): Storage {
  return {
    get length() { return saved.size; },
    key: (index) => [...saved.keys()][index] ?? null,
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => { saved.set(key, String(value)); },
    removeItem: (key) => { saved.delete(key); },
    clear: () => { saved.clear(); },
  };
}

/** A window with only the parts a test needs. */
export const testWindow = (parts: Record<string, unknown>) => parts as unknown as Window & typeof globalThis;
