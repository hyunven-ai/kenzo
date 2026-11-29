/**
 * Universal 2-Layer SWR (Stale-While-Revalidate) Cache Engine
 * Layer 1: In-memory Map (0 ms saat pindah menu)
 * Layer 2: IndexedDB master_cache (tetap instan setelah F5 / refresh)
 */

import { idbGetMasterCache, idbSetMasterCache } from './offlineDb';

export interface SwrEntry<T> {
  data: T;
  updatedAt: number;
  dirty?: boolean;
}

const memoryCache = new Map<string, SwrEntry<unknown>>();
const inFlightRequests = new Map<string, Promise<unknown>>();

export const DEFAULT_SWR_STALE_MS = 20_000; // 20 detik

export function getSwrMemory<T>(key: string): SwrEntry<T> | null {
  const hit = memoryCache.get(key);
  return hit ? (hit as SwrEntry<T>) : null;
}

export async function getSwrPersisted<T>(key: string): Promise<SwrEntry<T> | null> {
  const mem = getSwrMemory<T>(key);
  if (mem) return mem;

  const idbHit = await idbGetMasterCache<SwrEntry<T>>(`swr:${key}`);
  if (idbHit && idbHit.data !== undefined) {
    memoryCache.set(key, idbHit);
    return idbHit;
  }
  return null;
}

export async function setSwrCache<T>(key: string, data: T): Promise<SwrEntry<T>> {
  const entry: SwrEntry<T> = {
    data,
    updatedAt: Date.now(),
    dirty: false,
  };
  memoryCache.set(key, entry);
  idbSetMasterCache(`swr:${key}`, entry).catch(() => {});
  return entry;
}

export function isSwrStale(entry: SwrEntry<unknown> | null, staleTimeMs = DEFAULT_SWR_STALE_MS): boolean {
  if (!entry) return true;
  if (entry.dirty) return true;
  return Date.now() - entry.updatedAt > staleTimeMs;
}

/**
 * Deduplicated fetch + cache update
 */
export async function revalidateSwrKey<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key);
  if (existing) {
    return existing as Promise<T>;
  }

  const promise = (async () => {
    try {
      const fresh = await fetcher();
      await setSwrCache(key, fresh);
      return fresh;
    } finally {
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, promise);
  return promise;
}

/**
 * Tandai semua cache yang diawali prefix tertentu sebagai dirty agar segera di-refresh.
 */
export function invalidateSwrPrefix(prefix: string): void {
  for (const [key, entry] of memoryCache.entries()) {
    if (key.startsWith(prefix)) {
      entry.dirty = true;
      idbSetMasterCache(`swr:${key}`, entry).catch(() => {});
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('swr_cache_invalidated', { detail: { prefix } }));
  }
}

export function invalidateAllSwr(): void {
  for (const [key, entry] of memoryCache.entries()) {
    entry.dirty = true;
    idbSetMasterCache(`swr:${key}`, entry).catch(() => {});
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('swr_cache_invalidated', { detail: { prefix: '*' } }));
  }
}
