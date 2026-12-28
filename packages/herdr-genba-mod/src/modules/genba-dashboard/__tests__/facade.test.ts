import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExecResult } from 'herdr';
import {
  UPDATE_CHECK_COOLDOWN_MS,
  UPDATE_TIMEOUT_MS,
} from '../configuration/constraints.ts';
import { createDashboardFacade } from '../core/facade.ts';
import { createDashboardStore } from '../core/store.ts';
import type { DashboardRepository } from '../integration/repository.ts';

const ok = (stdout: unknown = ''): ExecResult => ({
  code: 0,
  stdout: typeof stdout === 'string' ? stdout : JSON.stringify(stdout),
  stderr: '',
});

const fail = (stderr: string, code = 1): ExecResult => ({
  code,
  stdout: '',
  stderr,
});

const createMockRepo = (
  overrides: Partial<DashboardRepository> = {},
): DashboardRepository => ({
  runGenba: vi.fn(async () => ok()),
  getVersion: vi.fn(async () => ok('0.1.1 (abc1234)\n')),
  checkUpdate: vi.fn(async () =>
    ok({
      current: '0.1.1',
      latest: 'v0.1.1',
      updateAvailable: false,
      url: 'https://github.com/xyashino/genba/releases/tag/v0.1.1',
    }),
  ),
  getQueue: vi.fn(async () =>
    ok({
      desired: 2,
      cells: [{ cellId: 'cell-1', state: 'idle' }],
      orders: [
        {
          slug: 'add-feature',
          status: 'delivered',
          title: 'Add feature',
          line: 'standard',
          prNumber: 42,
          prUrl: 'https://github.com/xyashino/genba/pull/42',
        },
      ],
    }),
  ),
  getInbox: vi.fn(async () =>
    ok({
      lines: ['standard', 'fast'],
      files: [{ path: 'orders/next.md', slug: 'next', state: 'ready' }],
    }),
  ),
  getIncidents: vi.fn(async () => ok([])),
  getStats: vi.fn(async () => ok({ totals: { orders: 1, jobs: 2 } })),
  getChecks: vi.fn(async () => ok([{ slug: 'add-feature', state: 'passing' }])),
  getOrderDetail: vi.fn(async () =>
    ok({ steps: [{ stationId: 'build', status: 'passed' }] }),
  ),
  getPrView: vi.fn(async () =>
    ok({
      pr: {
        number: 42,
        title: 'Add feature',
        state: 'open',
        url: 'https://github.com/xyashino/genba/pull/42',
      },
      checks: { state: 'passing' },
    }),
  ),
  mergePr: vi.fn(async () => ok()),
  rebasePr: vi.fn(async () => ok({ entries: [{ status: 'rebased-clean' }] })),
  pullRepo: vi.fn(async () => ok('Already up to date.\n')),
  openUrl: vi.fn(async () => ok()),
  ...overrides,
});

describe('dashboard facade', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads queue, inbox, incidents, stats, checks, and version on refresh', async () => {
    const store = createDashboardStore();
    const repo = createMockRepo();
    const notify = vi.fn();
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.refresh(notify);

    expect(facade.state.loading).toBe(false);
    expect(facade.state.error).toBeNull();
    expect(facade.state.version).toBe('0.1.1 (abc1234)');
    expect(facade.state.queue?.orders).toHaveLength(1);
    expect(facade.state.checksBySlug['add-feature']?.state).toBe('passing');
    expect(facade.state.inbox?.lines).toEqual(['standard', 'fast']);
    expect(notify).toHaveBeenCalled();
  });

  it('recovers cleanly when queue command fails then succeeds on retry', async () => {
    const store = createDashboardStore();
    const getQueue = vi
      .fn<DashboardRepository['getQueue']>()
      .mockResolvedValueOnce(fail('daemon unreachable'))
      .mockResolvedValueOnce(ok({ desired: 1, cells: [], orders: [] }));
    const repo = createMockRepo({ getQueue });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.refresh(() => {});
    expect(facade.state.queue).toBeNull();
    expect(facade.state.error).toBe('daemon unreachable');

    await facade.refresh(() => {});
    expect(facade.state.error).toBeNull();
    expect(facade.state.queue?.desired).toBe(1);
  });

  it('creates and queues a new order via modal keyboard typing and submit', async () => {
    const store = createDashboardStore();
    const runGenba = vi.fn(async () => ok({ slug: 'new-order' }));
    const repo = createMockRepo({ runGenba });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.refresh(() => {});
    facade.openNewOrder();
    for (const ch of 'New Order') {
      facade.handleModalKey({ key: ch });
    }
    await facade.submitNewOrder(() => {});

    expect(runGenba).toHaveBeenCalledWith([
      'orders',
      'create',
      '--title',
      'New Order',
      '--line',
      'standard',
      '--priority',
      'medium',
      '--import',
      '--json',
    ]);
    expect(facade.state.newOrderOpen).toBe(false);
    expect(facade.state.notice).toBe('Created new-order');
  });

  it('requires two-step merge confirmation in PR preview and reports merge failure', async () => {
    const store = createDashboardStore();
    const mergePr = vi
      .fn<DashboardRepository['mergePr']>()
      .mockResolvedValueOnce(fail('merge conflict'))
      .mockResolvedValueOnce(ok());
    const repo = createMockRepo({ mergePr });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.openPrPreview(
      { slug: 'add-feature', status: 'delivered', prNumber: 42 },
      () => {},
    );
    expect(facade.state.prPreview?.data?.pr.number).toBe(42);

    await facade.triggerPreviewMerge(() => {});
    expect(facade.state.prPreview?.confirmingMerge).toBe(true);
    expect(mergePr).not.toHaveBeenCalled();

    await facade.triggerPreviewMerge(() => {});
    expect(mergePr).toHaveBeenCalledWith('add-feature', 'squash');
    expect(facade.state.prPreview?.error).toBe('merge conflict');

    await facade.triggerPreviewMerge(() => {});
    await facade.triggerPreviewMerge(() => {});
    expect(facade.state.prPreview).toBeNull();
    expect(facade.state.notice).toBe('Merged add-feature (squash)');
  });

  it('throttles update checks across background refreshes', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-28T12:00:00Z'));
    const checkUpdate = vi.fn<DashboardRepository['checkUpdate']>(async () =>
      ok({
        current: '0.1.1',
        latest: 'v0.2.0',
        updateAvailable: true,
        url: 'https://github.com/xyashino/genba/releases/tag/v0.2.0',
      }),
    );
    const store = createDashboardStore();
    const repo = createMockRepo({ checkUpdate });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.refresh(() => {});
    expect(checkUpdate).toHaveBeenCalledTimes(1);
    expect(facade.state.updateInfo).toEqual({
      current: '0.1.1',
      latest: 'v0.2.0',
      url: 'https://github.com/xyashino/genba/releases/tag/v0.2.0',
    });

    vi.advanceTimersByTime(10_000);
    await facade.refresh(() => {});
    expect(checkUpdate).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(UPDATE_CHECK_COOLDOWN_MS);
    await facade.refresh(() => {});
    expect(checkUpdate).toHaveBeenCalledTimes(2);
  });

  it('clears update info and refreshes version only after update succeeds', async () => {
    const runGenba = vi
      .fn<DashboardRepository['runGenba']>()
      .mockResolvedValueOnce(fail('network error'))
      .mockResolvedValueOnce(ok('Updated to v0.2.0'));
    const getVersion = vi
      .fn<DashboardRepository['getVersion']>()
      .mockResolvedValueOnce(ok('0.1.1 (abc1234)\n'))
      .mockResolvedValueOnce(ok('0.2.0 (def5678)\n'));
    const checkUpdate = vi.fn<DashboardRepository['checkUpdate']>(async () =>
      ok({
        current: '0.1.1',
        latest: 'v0.2.0',
        updateAvailable: true,
        url: 'https://github.com/xyashino/genba/releases/tag/v0.2.0',
      }),
    );
    const store = createDashboardStore();
    const repo = createMockRepo({ runGenba, getVersion, checkUpdate });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.refresh(() => {});
    expect(facade.state.updateInfo?.latest).toBe('v0.2.0');

    await facade.act('Update', ['update'], () => {}, {
      timeout: UPDATE_TIMEOUT_MS,
      onSuccess: () => facade.clearUpdateInfo(),
    });
    expect(runGenba).toHaveBeenCalledWith(['update'], UPDATE_TIMEOUT_MS);
    expect(facade.state.error).toBe('network error');
    expect(facade.state.updateInfo?.latest).toBe('v0.2.0');

    await facade.act('Update', ['update'], () => {}, {
      timeout: UPDATE_TIMEOUT_MS,
      onSuccess: () => facade.clearUpdateInfo(),
    });
    expect(facade.state.updateInfo).toBeNull();
    expect(facade.state.version).toBe('0.2.0 (def5678)');
    expect(facade.state.notice).toBe('Update ok');
  });
});
