'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  DEFAULT_SWR_STALE_MS,
  getSwrMemory,
  getSwrPersisted,
  isSwrStale,
  revalidateSwrKey,
  setSwrCache,
} from './swrCache';

export interface UseSwrOptions {
  staleTimeMs?: number;
  enabled?: boolean;
  invalidatePrefixes?: string[];
}

export function useSwrQuery<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: UseSwrOptions = {}
) {
  const staleTimeMs = options.staleTimeMs ?? DEFAULT_SWR_STALE_MS;
  const enabled = options.enabled ?? true;

  const initialMem = enabled ? getSwrMemory<T>(key) : null;
  const [data, setData] = useState<T | undefined>(initialMem ? initialMem.data : undefined);
  const [loading, setLoading] = useState<boolean>(enabled && !initialMem);
  const [revalidating, setRevalidating] = useState<boolean>(false);
  const [error, setError] = useState<string>('');

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const refresh = useCallback(
    async (force = false) => {
      if (!enabled) return;
      let hasLocalData = Boolean(getSwrMemory<T>(key));

      if (!force) {
        const persisted = await getSwrPersisted<T>(key);
        if (persisted) {
          setData(persisted.data);
          setLoading(false);
          hasLocalData = true;
          if (!isSwrStale(persisted, staleTimeMs)) {
            return persisted.data;
          }
        }
      }

      if (hasLocalData) {
        setRevalidating(true);
      } else {
        setLoading(true);
      }

      try {
        const fresh = await revalidateSwrKey(key, () => fetcherRef.current());
        setData(fresh);
        setError('');
        return fresh;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Gagal memuat data');
        return undefined;
      } finally {
        setLoading(false);
        setRevalidating(false);
      }
    },
    [key, enabled, staleTimeMs]
  );

  useEffect(() => {
    refresh(false);
  }, [refresh]);

  useEffect(() => {
    if (!enabled) return;
    const handleInvalidated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      const prefix = detail?.prefix as string | undefined;
      if (!prefix || prefix === '*' || key.startsWith(prefix) || options.invalidatePrefixes?.some(p => key.startsWith(p))) {
        refresh(true);
      }
    };
    window.addEventListener('swr_cache_invalidated', handleInvalidated);
    return () => window.removeEventListener('swr_cache_invalidated', handleInvalidated);
  }, [key, enabled, refresh, options.invalidatePrefixes]);

  const mutate = useCallback(
    async (nextData: T) => {
      setData(nextData);
      await setSwrCache(key, nextData);
    },
    [key]
  );

  return { data, loading, revalidating, error, refresh, mutate };
}
