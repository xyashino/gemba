import { describe, expect, it, vi } from 'vitest';
import type { ExecResult } from 'herdr';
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
  getActivity: vi.fn(async () => ok([])),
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

  it('resets stale repo state and refreshes when switching target', async () => {
    const store = createDashboardStore();
    const getQueue = vi
      .fn<DashboardRepository['getQueue']>()
      .mockResolvedValueOnce(
        ok({
          desired: 2,
          cells: [{ cellId: 'cell-1', state: 'idle' }],
          orders: [{ slug: 'old-order', status: 'delivered' }],
        }),
      )
      .mockResolvedValueOnce(fail('remote unreachable'));
    const getInbox = vi
      .fn<DashboardRepository['getInbox']>()
      .mockResolvedValueOnce(
        ok({
          lines: ['standard'],
          files: [{ path: 'orders/old.md', slug: 'old', state: 'ready' }],
        }),
      )
      .mockResolvedValueOnce(ok({ lines: [], files: [] }));
    const getIncidents = vi
      .fn<DashboardRepository['getIncidents']>()
      .mockResolvedValueOnce(ok([{ id: 'inc-1', reason: 'stuck' }]))
      .mockResolvedValueOnce(ok([]));
    const getStats = vi
      .fn<DashboardRepository['getStats']>()
      .mockResolvedValueOnce(ok({ totals: { orders: 5 } }))
      .mockResolvedValueOnce(ok({ totals: { orders: 0 } }));
    const getChecks = vi
      .fn<DashboardRepository['getChecks']>()
      .mockResolvedValueOnce(ok([{ slug: 'old-order', state: 'passing' }]))
      .mockResolvedValueOnce(ok([]));
    const repo = createMockRepo({
      getQueue,
      getInbox,
      getIncidents,
      getStats,
      getChecks,
    });
    const notify = vi.fn();
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/old-repo',
    }));

    await facade.refresh(notify);
    await facade.toggleOrder('old-order', notify);
    facade.selectInboxPath('orders/old.md');
    facade.toggleTargetPicker();

    expect(facade.state.selectedSlug).toBe('old-order');
    expect(facade.state.orderDetails['old-order']).toBeDefined();
    expect(facade.state.selectedInboxPath).toBe('orders/old.md');
    expect(facade.state.targetPickerOpen).toBe(true);

    await facade.selectTarget(
      { machine: 'remote-a', cwd: '/srv/new-repo' },
      notify,
    );

    expect(facade.state.selectedTarget).toEqual({
      machine: 'remote-a',
      cwd: '/srv/new-repo',
    });
    expect(facade.target()).toEqual({
      machine: 'remote-a',
      cwd: '/srv/new-repo',
    });
    expect(facade.state.targetPickerOpen).toBe(false);
    expect(facade.state.queue).toBeNull();
    expect(facade.state.inbox).toBeNull();
    expect(facade.state.incidents).toEqual([]);
    expect(facade.state.stats).toBeNull();
    expect(facade.state.checksBySlug).toEqual({});
    expect(facade.state.orderDetails).toEqual({});
    expect(facade.state.selectedSlug).toBeNull();
    expect(facade.state.selectedInboxPath).toBeNull();
    expect(facade.state.error).toBe('remote unreachable');
    expect(getQueue).toHaveBeenCalledTimes(2);
    expect(getInbox).toHaveBeenCalledTimes(2);
    expect(getIncidents).toHaveBeenCalledTimes(2);
    expect(getStats).toHaveBeenCalledTimes(2);
    expect(getChecks).toHaveBeenCalledTimes(2);
  });

  it('reloads queue, inbox, incidents, stats, and checks for the newly selected target', async () => {
    const store = createDashboardStore();
    const getQueue = vi
      .fn<DashboardRepository['getQueue']>()
      .mockResolvedValueOnce(
        ok({
          desired: 1,
          cells: [],
          orders: [{ slug: 'old-order', status: 'queued' }],
        }),
      )
      .mockResolvedValueOnce(
        ok({
          desired: 3,
          cells: [{ cellId: 'cell-2', state: 'running' }],
          orders: [{ slug: 'remote-order', status: 'running' }],
        }),
      );
    const getChecks = vi
      .fn<DashboardRepository['getChecks']>()
      .mockResolvedValueOnce(ok([{ slug: 'old-order', state: 'failing' }]))
      .mockResolvedValueOnce(ok([{ slug: 'remote-order', state: 'passing' }]));
    const repo = createMockRepo({ getQueue, getChecks });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/local-repo',
    }));

    await facade.refresh(() => {});
    await facade.selectTarget(
      { machine: 'remote-b', cwd: '/srv/other-repo' },
      () => {},
    );

    expect(facade.state.queue?.orders?.[0]?.slug).toBe('remote-order');
    expect(facade.state.checksBySlug).toEqual({
      'remote-order': { slug: 'remote-order', state: 'passing' },
    });
    expect(facade.state.error).toBeNull();
  });

  it('refreshes activity events and updates filter without crashing on failure', async () => {
    const store = createDashboardStore();
    const getActivity = vi
      .fn<DashboardRepository['getActivity']>()
      .mockResolvedValueOnce(
        ok([
          {
            timestamp: '2026-12-28T10:00:00.000Z',
            kind: 'station_start',
            orderSlug: 'add-feature',
            cellId: 'cell_1',
            stationId: 'build',
            summary: 'started build',
          },
        ]),
      )
      .mockResolvedValueOnce(null);
    const repo = createMockRepo({ getActivity });
    const notify = vi.fn();
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    facade.selectTab('activity');
    facade.selectActivityFilter('order');
    await facade.refreshActivity(notify);

    expect(facade.state.tab).toBe('activity');
    expect(facade.state.activityFilter).toBe('order');
    expect(facade.state.activityLoading).toBe(false);
    expect(facade.state.activity).toHaveLength(1);
    expect(facade.state.activity[0]?.cellId).toBe('cell_1');
    expect(notify).toHaveBeenCalled();

    await facade.refreshActivity(notify);
    expect(facade.state.activityLoading).toBe(false);
    expect(facade.state.activity).toHaveLength(1);
  });
});
