import { describe, expect, it, vi } from 'vitest';
import type { Project } from '@repo/contracts/projects.contract';
import { createCliFactoryClient } from '@repo/factory-client/cli-client';
import type { ForgePort } from '@repo/cell/probes';
import { parseRepoManifest } from '@repo/line/manifest';
import { syncIssueOrders } from '../cli/services/issue-orders-sync.ts';
import {
  pollRegisteredProjects,
  startIssuePoller,
} from '../cli/services/issue-poller.ts';

const makeManifest = (pollIntervalSeconds = 0) =>
  parseRepoManifest({
    project: 'demo',
    git: { provider: 'github' },
    orders: { label: 'genba:order', pollIntervalSeconds },
  });

const makeProject = (
  id: string,
  name: string,
  rootPath: string,
  adapter: Project['adapter'] = 'git-forge',
): Project => ({
  id,
  name,
  adapter,
  rootPath,
  maxCells: 1,
  configJson: null,
  createdAt: '2026-12-30T00:00:00.000Z',
  updatedAt: '2026-12-30T00:00:00.000Z',
});

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

describe('startIssuePoller', () => {
  it('stays disabled when pollIntervalSeconds is 0', async () => {
    vi.useFakeTimers();
    const sync = vi.fn(async () => undefined);

    const stop = startIssuePoller({ intervalSeconds: 0, sync });
    await vi.advanceTimersByTimeAsync(60_000);
    stop();

    expect(sync).not.toHaveBeenCalled();
    vi.useRealTimers();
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
    vi.useRealTimers();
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
    vi.useRealTimers();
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
    vi.useRealTimers();
  });
});

describe('pollRegisteredProjects', () => {
  it('polls git-forge projects with positive interval and isolates failures per project', async () => {
    const projects = [
      makeProject('p1', 'broken', '/repos/broken', 'git-forge'),
      makeProject('p2', 'healthy', '/repos/healthy', 'git-forge'),
      makeProject('p3', 'dir-proj', '/repos/dir', 'dir'),
      makeProject('p4', 'disabled', '/repos/disabled', 'git-forge'),
    ];
    const api = createCliFactoryClient({
      url: 'http://127.0.0.1:7072',
      token: 'tok',
      fetch: async () =>
        new Response(JSON.stringify({ code: 200, items: projects }), {
          status: 200,
        }),
    });
    const lastPolledAt = new Map<string, number>();
    const warn = vi.fn();
    const synced: string[] = [];
    const now = () => 100_000;

    await pollRegisteredProjects({
      api,
      lastPolledAt,
      now,
      warn,
      readManifest: (rootPath) =>
        rootPath === '/repos/disabled' ? makeManifest(0) : makeManifest(30),
      syncProject: async (project) => {
        if (project.id === 'p1') throw new Error('forge down');
        synced.push(project.id);
      },
    });

    expect(synced).toEqual(['p2']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('broken');
    expect(warn.mock.calls[0]?.[0]).toContain('forge down');

    await pollRegisteredProjects({
      api,
      lastPolledAt,
      now: () => 110_000,
      warn,
      readManifest: (rootPath) =>
        rootPath === '/repos/disabled' ? makeManifest(0) : makeManifest(30),
      syncProject: async (project) => {
        synced.push(project.id);
      },
    });

    expect(synced).toEqual(['p2']);
  });
});

describe('syncIssueOrders', () => {
  it('syncs open labeled issues, resolves issue refs, and sends projectId and activeIssueNumbers', async () => {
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
      projectId: 'proj-1',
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
        projectId: 'proj-1',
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
