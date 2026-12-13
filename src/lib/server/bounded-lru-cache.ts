/**
 * Bounded LRU + TTL cache for server-side in-memory lookups.
 *
 * Enforces both an entry count ceiling and an estimated byte ceiling so
 * user-driven queries (conversation search, skills search, project roots)
 * cannot grow V8 heap memory without bound in a long-lived desktop server.
 */
export type BoundedLruCacheOptions<V> = {
  maxEntries: number;
  maxBytes?: number;
  ttlMs?: number;
  /** Skip caching single values whose estimated byte size exceeds this cap. */
  maxEntryBytes?: number;
  sizeOf?: (value: V) => number;
};

type CacheRecord<V> = {
  value: V;
  bytes: number;
  expiresAt: number;
};

export class BoundedLruCache<K, V> {
  private readonly store = new Map<K, CacheRecord<V>>();
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly maxEntryBytes: number;
  private readonly ttlMs: number;
  private readonly sizeOf: (value: V) => number;
  private currentBytes = 0;

  constructor(options: BoundedLruCacheOptions<V>) {
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries));
    this.maxBytes = options.maxBytes ?? Number.POSITIVE_INFINITY;
    this.maxEntryBytes = options.maxEntryBytes ?? this.maxBytes;
    this.ttlMs = options.ttlMs ?? 0;
    this.sizeOf = options.sizeOf ?? (() => 0);
  }

  get size(): number {
    return this.store.size;
  }

  get bytes(): number {
    return this.currentBytes;
  }

  getCached(key: K, now?: number): V | undefined {
    const ts = now ?? Date.now();
    const rec = this.store.get(key);
    if (!rec) return undefined;
    if (rec.expiresAt > 0 && rec.expiresAt <= ts) {
      this.delete(key);
      return undefined;
    }
    // Refresh recency (Map preserves insertion order).
    this.store.delete(key);
    this.store.set(key, rec);
    return rec.value;
  }

  setCached(key: K, value: V, now?: number, ttlOverrideMs?: number): boolean {
    const ts = now ?? Date.now();
    const bytes = Math.max(0, this.sizeOf(value));
    if (bytes > this.maxEntryBytes || bytes > this.maxBytes) {
      this.delete(key);
      return false;
    }
    const existing = this.store.get(key);
    if (existing) {
      this.currentBytes -= existing.bytes;
      this.store.delete(key);
    }
    const effectiveTtl = ttlOverrideMs ?? this.ttlMs;
    const expiresAt = effectiveTtl > 0 ? ts + effectiveTtl : 0;
    this.store.set(key, { value, bytes, expiresAt });
    this.currentBytes += bytes;
    this.evict(ts);
    return true;
  }

  delete(key: K): boolean {
    const existing = this.store.get(key);
    if (!existing) return false;
    this.currentBytes -= existing.bytes;
    return this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
    this.currentBytes = 0;
  }

  keys(): IterableIterator<K> {
    return this.store.keys();
  }

  private evict(now: number): void {
    // First sweep expired entries at the oldest end, then evict LRU until within caps.
    for (const [key, rec] of this.store) {
      const expired = rec.expiresAt > 0 && rec.expiresAt <= now;
      if (!expired && this.store.size <= this.maxEntries && this.currentBytes <= this.maxBytes) {
        break;
      }
      this.store.delete(key);
      this.currentBytes -= rec.bytes;
    }
  }
}
