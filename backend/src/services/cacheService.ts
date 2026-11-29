interface CacheEntry<T> {
  data: T;
  expiresAt: number | null; // null = no expiry
  stale?: boolean;
}

/** Bounded LRU cap so in-process caching cannot creep memory on small hosts. */
export const MAX_CACHE_ENTRIES = 2000;

const cache = new Map<string, CacheEntry<unknown>>();

function touch(key: string, entry: CacheEntry<unknown>) {
  // Refresh Map insertion order for O(1) LRU recency tracking.
  cache.delete(key);
  cache.set(key, entry);
}

export function cacheGet<T>(key: string): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt !== null && Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  touch(key, entry);
  return entry.data as T;
}

/**
 * Read an entry along with whether it has been marked stale.
 *
 * Enables stale-while-revalidate: serve what we already have instantly, then
 * refresh in the background.
 */
export function cacheGetWithMeta<T>(key: string): { data: T; stale: boolean } | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt !== null && Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  touch(key, entry);
  return { data: entry.data as T, stale: entry.stale === true };
}

/**
 * Mark an entry stale without discarding it. A no-op when nothing is cached,
 * so callers can use it as a drop-in for cacheDelete at invalidation points.
 */
export function cacheMarkStale(key: string): void {
  const entry = cache.get(key);
  if (entry) entry.stale = true;
}

export function cacheSet<T>(key: string, data: T, ttlMs?: number): void {
  if (cache.has(key)) cache.delete(key);
  else if (cache.size >= MAX_CACHE_ENTRIES) {
    // Evict expired entries first, then oldest LRU key.
    const now = Date.now();
    for (const [k, v] of cache.entries()) {
      if (v.expiresAt !== null && now > v.expiresAt) cache.delete(k);
      if (cache.size < MAX_CACHE_ENTRIES) break;
    }
    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }
  cache.set(key, {
    data,
    expiresAt: ttlMs !== undefined ? Date.now() + ttlMs : null,
  });
}

export function cacheDelete(key: string): void {
  cache.delete(key);
}

export function cacheClearByPrefix(prefix: string): void {
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) {
      cache.delete(key);
    }
  }
}

export function cacheSize(): number {
  return cache.size;
}
