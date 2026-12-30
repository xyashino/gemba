import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCliFactoryClient } from '@repo/factory-client/cli-client';
import type { ForgePort } from '@repo/cell/probes';
import { parseRepoManifest } from '@repo/line/manifest';
import { syncIssueOrders } from '../cli/services/issue-orders-sync.ts';
import {
  startDaemonIssuePoller,
  startIssuePoller,
} from '../cli/services/issue-poller.ts';

const tempDirs: string[] = [];

const makeRepo = (pollIntervalSeconds: number): string => {
  const dir = mkdtempSync(join(tmpdir(), 'genba-poller-'));
  tempDirs.push(dir);
  mkdirSync(join(dir, '.genba'), { recursive: true });
  writeFileSync(
    join(dir, '.genba', 'config.json'),
    JSON.stringify({
      project: 'demo',
      git: { provider: 'github' },
      orders: { label: 'genba:order', pollIntervalSeconds },
    }),
  );
  return dir;
};

const makeManifest = (pollIntervalSeconds = 0) =>
  parseRepoManifest({
    project: 'demo',
    git: { provider: 'github' },
    orders: { label: 'genba:order', pollIntervalSeconds },
  });

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

afterEach(() => {
  vi.useRealTimers();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('startIssuePoller', () => {
  it('stays disabled when pollIntervalSeconds is 0', async () => {
    vi.useFakeTimers();
    const sync = vi.fn(async () => undefined);

    const stop = startIssuePoller({ intervalSeconds: 0, sync });
    await vi.advanceTimersByTimeAsync(60_000);
    stop();

    expect(sync).not.toHaveBeenCalled();
  });

  it('skips overlapping ticks while a poll is still in flight', async () => {
    vi.useFakeTimers();
    let releaseFirst!: () => void;
    let calls = 0;
    const sync = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      }
    });

    const stop = startIssuePoller({ intervalSeconds: 10, sync });

    await vi.advanceTimersByTimeAsync(10_000);
    expect(sync).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(sync).toHaveBeenCalledTimes(1);

    releaseFirst();
    await flushMicrotasks();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(sync).toHaveBeenCalledTimes(2);
    stop();
  });

  it('logs a warning on poll failure and retries on the next interval', async () => {
    vi.useFakeTimers();
    const warn = vi.fn();
    const sync = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('rate limited'))
      .mockResolvedValueOnce(undefined);

    const stop = startIssuePoller({ intervalSeconds: 5, sync, warn });

    await vi.advanceTimersByTimeAsync(5_000);
    await flushMicrotasks();
    expect(warn).toHaveBeenCalledWith('issue poll failed: rate limited');

    await vi.advanceTimersByTimeAsync(5_000);
    await flushMicrotasks();
    expect(sync).toHaveBeenCalledTimes(2);
    stop();
  });

  it('stops polling cleanly after shutdown', async () => {
    vi.useFakeTimers();
    const sync = vi.fn(async () => undefined);

    const stop = startIssuePoller({ intervalSeconds: 5, sync });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sync).toHaveBeenCalledTimes(1);

    stop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sync).toHaveBeenCalledTimes(1);
  });
});

describe('startDaemonIssuePoller', () => {
  it('returns a noop stop function when manifest pollIntervalSeconds is 0', () => {
    const repoRoot = makeRepo(0);
    const warn = vi.fn();

    const stop = startDaemonIssuePoller({
      repoRoot,
      daemonUrl: 'http://127.0.0.1:7072',
      cliToken: 'token',
      warn,
    });
    stop();

    expect(warn).not.toHaveBeenCalled();
  });
});

describe('syncIssueOrders', () => {
  it('syncs open labeled issues, resolves issue refs, and sends activeIssueNumbers', async () => {
    const posted: unknown[] = [];
    const listIssues = vi.fn<ForgePort['listIssues']>(async () => [
      {
        number: 10,
        url: 'https://github.com/org/repo/issues/10',
        title: 'First order',
        body: '---\nslug: first-order\nline: standard\npriority: high\n---\n\n## Objective\nDo first\n',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
      {
        number: 11,
        url: 'https://github.com/org/repo/issues/11',
        title: 'Second order',
        body: '---\nslug: second-order\nline: standard\ndepends_on: "#10"\n---\n\n## Objective\nDo second\n',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ]);
    const getIssue = vi.fn<ForgePort['getIssue']>(async () => {
      throw new Error('unexpected getIssue');
    });
    const api = createCliFactoryClient({
      url: 'http://127.0.0.1:7072',
      token: 'tok',
      fetch: async (input, init) => {
        const url = new URL(input);
        if (init.method === 'GET' && url.pathname === '/api/v1/orders') {
          return new Response(
            JSON.stringify({ code: 200, items: [], nextCursor: null }),
            { status: 200 },
          );
        }
        if (
          init.method === 'POST' &&
          url.pathname === '/api/v1/orders/import'
        ) {
          posted.push(JSON.parse(String(init.body)));
          return new Response(
            JSON.stringify({
              code: 200,
              imported: 2,
              updated: 0,
              cancelled: 0,
              skipped: 0,
            }),
            { status: 200 },
          );
        }
        throw new Error(`unexpected ${init.method} ${url.pathname}`);
      },
    });

    const result = await syncIssueOrders({
      repoRoot: '/repo',
      manifest: makeManifest(30),
      forge: { listIssues, getIssue },
      api,
    });

    expect(listIssues).toHaveBeenCalledWith('/repo', {
      label: 'genba:order',
      state: 'open',
    });
    expect(result).toEqual({
      imported: 2,
      updated: 0,
      cancelled: 0,
      skipped: 0,
      notQueued: 0,
    });
    expect(posted).toEqual([
      {
        orders: [
          expect.objectContaining({
            slug: 'first-order',
            issueNumber: 10,
            parentSlug: null,
          }),
          expect.objectContaining({
            slug: 'second-order',
            issueNumber: 11,
            parentSlug: 'first-order',
          }),
        ],
        activeIssueNumbers: [10, 11],
      },
    ]);
  });
});
