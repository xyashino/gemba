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

const snapshotPayload = (overrides: Record<string, unknown> = {}) => ({
  version: '0.1.1 (abc1234)',
  seq: 1,
  queue: {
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
  },
  inbox: {
    lines: ['standard', 'fast'],
    files: [{ path: 'orders/next.md', slug: 'next', state: 'ready' }],
  },
  incidents: [],
  stats: { totals: { orders: 1, jobs: 2 } },
  activity: [
    {
      timestamp: '2026-12-28T10:00:00.000Z',
      kind: 'station_passed',
      orderSlug: 'add-feature',
      cellId: 'cell-1',
      stationId: 'build',
      summary: 'build passed',
    },
  ],
  ...overrides,
});

const flushMicrotasks = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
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
  getSnapshot: vi.fn(async () => ok(snapshotPayload())),
  waitEvents: vi.fn(async () => ok({ seq: 1, timedOut: true, events: [] })),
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
  it('loads queue, inbox, incidents, stats, activity, and version from a single snapshot call', async () => {
    const store = createDashboardStore();
    const repo = createMockRepo();
    const notify = vi.fn();
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.refresh(notify);
    await flushMicrotasks();

    expect(repo.getSnapshot).toHaveBeenCalledTimes(1);
    expect(repo.getQueue).not.toHaveBeenCalled();
    expect(repo.getInbox).not.toHaveBeenCalled();
    expect(repo.getIncidents).not.toHaveBeenCalled();
    expect(repo.getStats).not.toHaveBeenCalled();
    expect(repo.getVersion).not.toHaveBeenCalled();
    expect(facade.state.loading).toBe(false);
    expect(facade.state.error).toBeNull();
    expect(facade.state.snapshotSupported).toBe(true);
    expect(facade.state.lastEventSeq).toBe(1);
    expect(facade.state.version).toBe('0.1.1 (abc1234)');
    expect(facade.state.queue?.orders).toHaveLength(1);
    expect(facade.state.checksBySlug['add-feature']?.state).toBe('passing');
    expect(facade.state.inbox?.lines).toEqual(['standard', 'fast']);
    expect(facade.state.activity).toHaveLength(1);
    expect(notify).toHaveBeenCalled();
  });

  it('keeps existing state intact when snapshot reports unchanged seq', async () => {
    const store = createDashboardStore();
    const getSnapshot = vi
      .fn<DashboardRepository['getSnapshot']>()
      .mockResolvedValueOnce(ok(snapshotPayload({ seq: 4 })))
      .mockResolvedValueOnce(ok({ unchanged: true, seq: 4 }));
    const repo = createMockRepo({ getSnapshot });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.refresh(() => {});
    await facade.refresh(() => {});

    expect(getSnapshot).toHaveBeenNthCalledWith(2, {
      sinceSeq: 4,
      statsRange: 'all',
      activityLimit: 50,
    });
    expect(facade.state.error).toBeNull();
    expect(facade.state.lastEventSeq).toBe(4);
    expect(facade.state.queue?.orders?.[0]?.slug).toBe('add-feature');
    expect(repo.getChecks).toHaveBeenCalledTimes(1);
  });

  it('falls back transparently to legacy commands when snapshot is unsupported', async () => {
    const store = createDashboardStore();
    const getSnapshot = vi
      .fn<DashboardRepository['getSnapshot']>()
      .mockResolvedValueOnce(fail('Usage: genba <command>', 2));
    const getQueue = vi
      .fn<DashboardRepository['getQueue']>()
      .mockResolvedValueOnce(fail('daemon unreachable'))
      .mockResolvedValueOnce(ok({ desired: 1, cells: [], orders: [] }));
    const repo = createMockRepo({ getSnapshot, getQueue });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.refresh(() => {});
    expect(facade.state.snapshotSupported).toBe(false);
    expect(facade.state.queue).toBeNull();
    expect(facade.state.error).toBe('daemon unreachable');

    await facade.refresh(() => {});
    expect(getSnapshot).toHaveBeenCalledTimes(1);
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
    const getSnapshot = vi
      .fn<DashboardRepository['getSnapshot']>()
      .mockResolvedValueOnce(
        ok(
          snapshotPayload({
            seq: 3,
            queue: {
              desired: 2,
              cells: [{ cellId: 'cell-1', state: 'idle' }],
              orders: [{ slug: 'old-order', status: 'delivered' }],
            },
            inbox: {
              lines: ['standard'],
              files: [{ path: 'orders/old.md', slug: 'old', state: 'ready' }],
            },
            incidents: [{ id: 'inc-1', reason: 'stuck' }],
            stats: { totals: { orders: 5 } },
          }),
        ),
      )
      .mockResolvedValueOnce(fail('remote unreachable', 3));
    const getChecks = vi
      .fn<DashboardRepository['getChecks']>()
      .mockResolvedValueOnce(ok([{ slug: 'old-order', state: 'passing' }]))
      .mockResolvedValueOnce(ok([]));
    const repo = createMockRepo({
      getSnapshot,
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
    expect(facade.state.lastEventSeq).toBeNull();
    expect(facade.state.snapshotSupported).toBeNull();
    expect(facade.state.error).toBe('remote unreachable');
    expect(getSnapshot).toHaveBeenCalledTimes(2);
  });

  it('reloads snapshot and checks for the newly selected target', async () => {
    const store = createDashboardStore();
    const getSnapshot = vi
      .fn<DashboardRepository['getSnapshot']>()
      .mockResolvedValueOnce(
        ok(
          snapshotPayload({
            queue: {
              desired: 1,
              cells: [],
              orders: [{ slug: 'old-order', status: 'queued' }],
            },
          }),
        ),
      )
      .mockResolvedValueOnce(
        ok(
          snapshotPayload({
            seq: 10,
            queue: {
              desired: 3,
              cells: [{ cellId: 'cell-2', state: 'running' }],
              orders: [{ slug: 'remote-order', status: 'running' }],
            },
          }),
        ),
      );
    const getChecks = vi
      .fn<DashboardRepository['getChecks']>()
      .mockResolvedValueOnce(ok([{ slug: 'old-order', state: 'failing' }]))
      .mockResolvedValueOnce(ok([{ slug: 'remote-order', state: 'passing' }]));
    const repo = createMockRepo({ getSnapshot, getChecks });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/local-repo',
    }));

    await facade.refresh(() => {});
    await facade.selectTarget(
      { machine: 'remote-b', cwd: '/srv/other-repo' },
      () => {},
    );
    await flushMicrotasks();

    expect(facade.state.queue?.orders?.[0]?.slug).toBe('remote-order');
    expect(facade.state.lastEventSeq).toBe(10);
    expect(facade.state.checksBySlug).toEqual({
      'remote-order': { slug: 'remote-order', state: 'passing' },
    });
    expect(facade.state.error).toBeNull();
  });

  it('discards in-flight snapshot responses from a previous target', async () => {
    const store = createDashboardStore();
    let resolveOld: (res: ExecResult) => void = () => {};
    const getSnapshot = vi
      .fn<DashboardRepository['getSnapshot']>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOld = resolve;
          }),
      )
      .mockResolvedValueOnce(
        ok(
          snapshotPayload({
            seq: 9,
            queue: {
              desired: 1,
              cells: [],
              orders: [{ slug: 'new-target-order', status: 'queued' }],
            },
          }),
        ),
      );
    const repo = createMockRepo({ getSnapshot });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/old-repo',
    }));

    const oldRefresh = facade.refresh(() => {});
    await facade.selectTarget(
      { machine: 'remote-c', cwd: '/new-repo' },
      () => {},
    );
    resolveOld(
      ok(
        snapshotPayload({
          seq: 1,
          queue: {
            desired: 1,
            cells: [],
            orders: [{ slug: 'stale-order', status: 'running' }],
          },
        }),
      ),
    );
    await oldRefresh;

    expect(facade.state.queue?.orders?.[0]?.slug).toBe('new-target-order');
    expect(facade.state.lastEventSeq).toBe(9);
  });

  it('triggers refresh on live events, defers while busy, and guards concurrent waits', async () => {
    const store = createDashboardStore();
    let resolveWait: (res: ExecResult) => void = () => {};
    const waitEvents = vi
      .fn<DashboardRepository['waitEvents']>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveWait = resolve;
          }),
      )
      .mockResolvedValueOnce(ok({ seq: 2, timedOut: true, events: [] }))
      .mockResolvedValueOnce(
        ok({
          seq: 3,
          timedOut: false,
          events: [{ seq: 3, event: { kind: 'order_updated' } }],
        }),
      )
      .mockResolvedValueOnce(fail('daemon stopped', 3));
    let currentSeq = 1;
    const getSnapshot = vi
      .fn<DashboardRepository['getSnapshot']>()
      .mockImplementation(async (opts) => {
        if (opts.sinceSeq === currentSeq) {
          return ok({ unchanged: true, seq: currentSeq });
        }
        return ok(snapshotPayload({ seq: currentSeq }));
      });
    const repo = createMockRepo({ waitEvents, getSnapshot });
    const notify = vi.fn();
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.refresh(notify);
    const first = facade.stepEvents(notify);
    const overlapping = await facade.stepEvents(notify);
    expect(overlapping).toBe('idle');
    currentSeq = 2;
    resolveWait(
      ok({
        seq: 2,
        timedOut: false,
        events: [{ seq: 2, event: { kind: 'station_passed' } }],
      }),
    );
    expect(await first).toBe('continue');
    expect(getSnapshot).toHaveBeenCalledTimes(2);
    expect(getSnapshot).toHaveBeenNthCalledWith(2, {
      sinceSeq: null,
      statsRange: 'all',
      activityLimit: 50,
    });
    expect(facade.state.lastEventSeq).toBe(2);

    expect(await facade.stepEvents(notify)).toBe('continue');
    expect(getSnapshot).toHaveBeenCalledTimes(2);

    store.state.busy = 'Merge';
    expect(await facade.stepEvents(notify)).toBe('continue');
    expect(facade.state.pendingRefresh).toBe(true);
    expect(getSnapshot).toHaveBeenCalledTimes(2);

    expect(await facade.stepEvents(notify)).toBe('backoff');
  });

  it('discards in-flight events wait results after target switch', async () => {
    const store = createDashboardStore();
    let resolveWait: (res: ExecResult) => void = () => {};
    const waitEvents = vi.fn<DashboardRepository['waitEvents']>(
      () =>
        new Promise((resolve) => {
          resolveWait = resolve;
        }),
    );
    const getSnapshot = vi
      .fn<DashboardRepository['getSnapshot']>()
      .mockResolvedValueOnce(ok(snapshotPayload({ seq: 1 })))
      .mockResolvedValueOnce(ok(snapshotPayload({ seq: 20 })));
    const repo = createMockRepo({ waitEvents, getSnapshot });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/old',
    }));

    await facade.refresh(() => {});
    const waiting = facade.stepEvents(() => {});
    await facade.selectTarget({ machine: 'vps', cwd: '/new' }, () => {});
    resolveWait(
      ok({
        seq: 99,
        timedOut: false,
        events: [{ seq: 99, event: { kind: 'stale' } }],
      }),
    );
    expect(await waiting).toBe('continue');
    expect(facade.state.lastEventSeq).toBe(20);
    expect(facade.state.pendingRefresh).toBe(false);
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
