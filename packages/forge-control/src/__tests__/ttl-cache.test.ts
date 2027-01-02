import { describe, expect, it, vi } from 'vitest';
import { createTtlCache } from '../ttl-cache.ts';

describe('ttl-cache', () => {
  it('returns cached value until ttl expires', async () => {
    let now = 1_000;
    const cache = createTtlCache({ ttlMs: 30_000, now: () => now });
    const loader = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce('first')
      .mockResolvedValueOnce('second');

    const first = await cache.getOrLoad('repo-a', 'inbox', loader);
    now += 29_999;
    const hit = await cache.getOrLoad('repo-a', 'inbox', loader);
    now += 1;
    const afterExpiry = await cache.getOrLoad('repo-a', 'inbox', loader);

    expect(first).toBe('first');
    expect(hit).toBe('first');
    expect(afterExpiry).toBe('second');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('bypasses cache when forceRefresh is true', async () => {
    const cache = createTtlCache({ ttlMs: 30_000, now: () => 0 });
    const loader = vi
      .fn<() => Promise<number>>()
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2);

    const first = await cache.getOrLoad('repo-a', 'openPrs', loader);
    const refreshed = await cache.getOrLoad('repo-a', 'openPrs', loader, {
      forceRefresh: true,
    });

    expect(first).toBe(1);
    expect(refreshed).toBe(2);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent uncached loads with single-flight promise', async () => {
    const cache = createTtlCache({ ttlMs: 30_000, now: () => 0 });
    let resolveLoad!: (value: string) => void;
    const loader = vi.fn<() => Promise<string>>(
      () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
    );

    const callA = cache.getOrLoad('repo-a', 'checks', loader);
    const callB = cache.getOrLoad('repo-a', 'checks', loader);
    resolveLoad('ok');
    const [resultA, resultB] = await Promise.all([callA, callB]);

    expect(resultA).toBe('ok');
    expect(resultB).toBe('ok');
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('does not cache rejected loads and allows immediate retry', async () => {
    const cache = createTtlCache({ ttlMs: 30_000, now: () => 0 });
    const loader = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('rate limited'))
      .mockResolvedValueOnce('recovered');

    await expect(cache.getOrLoad('repo-a', 'openPrs', loader)).rejects.toThrow(
      'rate limited',
    );
    const retried = await cache.getOrLoad('repo-a', 'openPrs', loader);

    expect(retried).toBe('recovered');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('invalidates a single kind, a single repo, or the entire cache', () => {
    const cache = createTtlCache({ ttlMs: 30_000, now: () => 0 });
    cache.set('repo-a:inbox', 'a-inbox');
    cache.set('repo-a:openPrs', 'a-prs');
    cache.set('repo-b:inbox', 'b-inbox');

    cache.invalidate('repo-a', 'inbox');
    expect(cache.get('repo-a:inbox')).toBeUndefined();
    expect(cache.get('repo-a:openPrs')).toBe('a-prs');
    expect(cache.get('repo-b:inbox')).toBe('b-inbox');

    cache.invalidateRepo('repo-a');
    expect(cache.get('repo-a:openPrs')).toBeUndefined();
    expect(cache.get('repo-b:inbox')).toBe('b-inbox');

    cache.clear();
    expect(cache.get('repo-b:inbox')).toBeUndefined();
  });

  it('does not cache stale in-flight load after invalidation', async () => {
    const cache = createTtlCache({ ttlMs: 30_000, now: () => 0 });
    let resolveStale!: (value: string) => void;
    const loader = vi.fn<() => Promise<string>>(
      () =>
        new Promise((resolve) => {
          resolveStale = resolve;
        }),
    );

    const pending = cache.getOrLoad('repo-a', 'inbox', loader);
    cache.invalidate('repo-a', 'inbox');
    resolveStale('stale');
    const result = await pending;

    expect(result).toBe('stale');
    expect(cache.get('repo-a:inbox')).toBeUndefined();
  });

  it('does not let stale in-flight load overwrite forceRefresh result', async () => {
    const cache = createTtlCache({ ttlMs: 30_000, now: () => 0 });
    let resolveStale!: (value: string) => void;
    let resolveFresh!: (value: string) => void;
    const loader = vi
      .fn<() => Promise<string>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStale = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFresh = resolve;
          }),
      );

    const staleCall = cache.getOrLoad('repo-a', 'openPrs', loader);
    const freshCall = cache.getOrLoad('repo-a', 'openPrs', loader, {
      forceRefresh: true,
    });
    resolveFresh('fresh');
    expect(await freshCall).toBe('fresh');
    resolveStale('stale');
    expect(await staleCall).toBe('stale');
    expect(cache.get('repo-a:openPrs')).toBe('fresh');
  });
});
