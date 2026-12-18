/** Make a stored key the newest entry without changing its value shape. */
export function setNewestMapEntry<Key, Value>(entries: Map<Key, Value>, key: Key, value: Value): void {
  entries.delete(key);
  entries.set(key, value);
}

/** Drop the oldest entries in insertion order. The caller owns its recency policy. */
export function trimOldestMapEntries<Key, Value>(entries: Map<Key, Value>, limit: number): void {
  while (entries.size > limit) {
    const oldest = entries.keys().next();
    if (oldest.done) return;
    entries.delete(oldest.value);
  }
}
