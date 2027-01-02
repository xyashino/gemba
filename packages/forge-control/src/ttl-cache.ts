import { DEFAULT_CACHE_TTL_MS } from './types.ts';
import type { CacheKind } from './types.ts';

type CacheEntry<T> = {
  value: T;
  expiresAt: number;
};

export type TtlCacheOptions = {
  ttlMs?: number;
  now?: () => number;
};

export type LoadOptions = {
  forceRefresh?: boolean;
};

export type TtlCache = {
  get<T>(key: string): T | undefined;
  set<T>(key: string, value: T): void;
  invalidate(repoKey: string, kind?: CacheKind): void;
  invalidateRepo(repoKey: string): void;
  clear(): void;
  getOrLoad<T>(
    repoKey: string,
    kind: CacheKind,
    loader: () => Promise<T>,
    opts?: LoadOptions,
  ): Promise<T>;
};

const keyOf = (repoKey: string, kind: CacheKind): string =>
  `${repoKey}:${kind}`;

export const createTtlCache = (options: TtlCacheOptions = {}): TtlCache => {
  const ttlMs = options.ttlMs ?? DEFAULT_CACHE_TTL_MS;
  const now = options.now ?? Date.now;
  const entries = new Map<string, CacheEntry<unknown>>();
  const inFlight = new Map<string, Promise<unknown>>();

  const get = <T>(key: string): T | undefined => {
    const entry = entries.get(key);
    if (entry === undefined) return undefined;
    if (now() >= entry.expiresAt) {
      entries.delete(key);
      return undefined;
    }
    return entry.value as T;
  };

  const set = <T>(key: string, value: T): void => {
    entries.set(key, { value, expiresAt: now() + ttlMs });
  };

  const invalidate = (repoKey: string, kind?: CacheKind): void => {
    if (kind !== undefined) {
      const key = keyOf(repoKey, kind);
      entries.delete(key);
      inFlight.delete(key);
      return;
    }
    const prefix = `${repoKey}:`;
    for (const key of entries.keys()) {
      if (key.startsWith(prefix)) entries.delete(key);
    }
    for (const key of inFlight.keys()) {
      if (key.startsWith(prefix)) inFlight.delete(key);
    }
  };

  return {
    get,
    set,
    invalidate,
    invalidateRepo: (repoKey) => invalidate(repoKey),
    clear: () => {
      entries.clear();
      inFlight.clear();
    },
    getOrLoad: async <T>(
      repoKey: string,
      kind: CacheKind,
      loader: () => Promise<T>,
      opts?: LoadOptions,
    ): Promise<T> => {
      const key = keyOf(repoKey, kind);
      const forceRefresh = opts?.forceRefresh === true;
      if (!forceRefresh) {
        const cached = get<T>(key);
        if (cached !== undefined) return cached;
        const pending = inFlight.get(key);
        if (pending !== undefined) return pending as Promise<T>;
      }
      const promise = loader().then(
        (value) => {
          if (inFlight.get(key) === promise) {
            set(key, value);
            inFlight.delete(key);
          }
          return value;
        },
        (error: unknown) => {
          if (inFlight.get(key) === promise) inFlight.delete(key);
          throw error;
        },
      );
      inFlight.set(key, promise);
      return promise;
    },
  };
};
