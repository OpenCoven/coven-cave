function parseStoredJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function readStoredValue(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStoredValue(key: string, value: string | number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // Storage can be unavailable while the UI change still applies.
  }
}

/** A valid empty array is distinct from missing or malformed storage. */
export function parseStoredStringArray(raw: string | null): string[] | null {
  const value = parseStoredJson(raw);
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : null;
}

export function readStoredStringArray(key: string): string[] {
  return parseStoredStringArray(readStoredValue(key)) ?? [];
}

/** Best-effort legacy preference loading. Callers own field validation. */
export function readStoredObject<Value>(key: string): Record<string, Value> | null {
  const value = parseStoredJson(readStoredValue(key));
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, Value>
    : null;
}
