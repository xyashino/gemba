import { describe, expect, it, vi } from 'vitest';
import type { ExecResult } from 'herdr';
import {
  INBOX_REFRESH_MS,
  OPEN_PRS_REFRESH_MS,
  RECONNECT_BACKOFF_MS,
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
        prUrl: 'https://github.com/xyashino/gemba/pull/42',
      },
    ],
  },
  inbox: {
    lines: ['standard', 'fast'],
    label: 'genba:order',
    issues: [
      {
        issueNumber: 12,
        issueUrl: 'https://github.com/xyashino/gemba/issues/12',
        slug: 'next',
        state: 'ready',
      },
    ],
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
  runGemba: vi.fn(async () => ok()),
  getChecks: vi.fn(async () => ok([{ slug: 'add-feature', state: 'passing' }])),
  getInbox: vi.fn(async () =>
    ok({ lines: ['standard', 'fast'], label: 'genba:order', issues: [] }),
  ),
  getOpenPrs: vi.fn(async () => ok([])),
  syncPrs: vi.fn(async () =>
    ok({ updated: [], open: [], stacked: [], skipped: [] }),
  ),
  getSnapshot: vi.fn(async () => ok(snapshotPayload())),
  getOrderDetail: vi.fn(async () =>
    ok({ steps: [{ stationId: 'build', status: 'passed' }] }),
  ),
  getPrView: vi.fn(async () =>
    ok({
      pr: {
        number: 42,
        title: 'Add feature',
        state: 'open',
        url: 'https://github.com/xyashino/gemba/pull/42',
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
    expect(facade.isLoading).toBe(false);
    expect(facade.state.error).toBeNull();
    expect(facade.state.connection).toEqual({
      state: 'live',
      seq: 1,
      activity: 'streaming',
    });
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
      machineId: 'local',
      sinceSeq: 4,
      statsRange: 'all',
      activityLimit: 50,
    });
    expect(facade.state.error).toBeNull();
    expect(facade.state.lastEventSeq).toBe(4);
    expect(facade.state.queue?.orders?.[0]?.slug).toBe('add-feature');
    expect(repo.getChecks).toHaveBeenCalledTimes(1);
  });

  it('scales, stops, and starts a machine via client HTTP and startServer', async () => {
    const store = createDashboardStore();
    const send = vi.fn(async () => ({
      ok: true as const,
      status: 200,
      body: '{}',
    }));
    const client = {
      connected: true,
      url: 'http://127.0.0.1:41234',
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        url: 'http://127.0.0.1:41234',
        eventSeq: 1,
      })),
      disconnect: vi.fn(async () => {}),
      send,
      subscribeEvents: vi.fn(async () => {}),
    };
    const startServer = vi.fn(async () => ok('started'));
    const repo = createMockRepo({
      getSnapshot: vi.fn(async () =>
        ok(
          snapshotPayload({
            queue: {
              desired: 3,
              cells: [{ cellId: 'cell-1', state: 'idle' }],
              orders: [],
            },
          }),
        ),
      ),
    });
    const facade = createDashboardFacade(
      store,
      repo,
      () => ({ machine: null, cwd: '/repo' }),
      { client, startServer },
    );

    await facade.connect(() => {});
    await facade.scaleMachineCells('local', 3, () => {});
    expect(send).toHaveBeenCalledWith(
      '/api/v1/cells/scale',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ count: 3 }),
      },
      'local',
    );
    expect(facade.state.machines.local?.desiredCells).toBe(3);

    await facade.stopMachine('local', () => {});
    expect(send).toHaveBeenCalledWith(
      '/api/v1/shutdown',
      { method: 'POST' },
      'local',
    );
    expect(facade.state.machines.local?.connection).toEqual({
      state: 'no_daemon',
    });

    await facade.startMachine('local', () => {});
    expect(startServer).toHaveBeenCalledWith({ machine: null, cwd: '/repo' });
    expect(client.connect).toHaveBeenCalledTimes(2);
  });

  it('refreshes the scaled non-active machine instead of the active target', async () => {
    const store = createDashboardStore();
    const send = vi.fn(async () => ({
      ok: true as const,
      status: 200,
      body: '{}',
    }));
    const client = {
      connected: true,
      url: 'http://127.0.0.1:41234',
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        url: 'http://127.0.0.1:41234',
        eventSeq: 1,
      })),
      disconnect: vi.fn(async () => {}),
      send,
      subscribeEvents: vi.fn(async () => {}),
    };
    const getSnapshot = vi.fn<DashboardRepository['getSnapshot']>(
      async (arg) => {
        if (arg.machineId === 'vps-eu') {
          return ok(
            snapshotPayload({
              seq: 7,
              queue: {
                desired: 4,
                cells: [{ cellId: 'vps-cell-1', state: 'running' }],
                orders: [{ slug: 'vps-order', status: 'running' }],
              },
            }),
          );
        }
        return ok(
          snapshotPayload({
            seq: 1,
            queue: {
              desired: 1,
              cells: [{ cellId: 'local-cell-1', state: 'idle' }],
              orders: [{ slug: 'local-order', status: 'queued' }],
            },
          }),
        );
      },
    );
    const repo = createMockRepo({ getSnapshot });
    const facade = createDashboardFacade(
      store,
      repo,
      () => ({ machine: null, cwd: '/repo' }),
      {
        client,
        getMachines: () => [
          {
            name: 'vps-eu',
            target: 'vps-eu',
            state: 'connected',
            hasGemba: true,
          },
        ],
      },
    );

    await facade.connect(() => {});
    await facade.connectMachine(
      { machine: 'vps-eu', cwd: '/srv/eu' },
      () => {},
    );
    getSnapshot.mockClear();

    await facade.scaleMachineCells('vps-eu', 4, () => {});

    expect(send).toHaveBeenCalledWith(
      '/api/v1/cells/scale',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ count: 4 }),
      },
      'vps-eu',
    );
    expect(getSnapshot).toHaveBeenCalledTimes(1);
    expect(getSnapshot).toHaveBeenCalledWith({
      machineId: 'vps-eu',
      sinceSeq: null,
      statsRange: 'all',
      activityLimit: 50,
    });
    expect(facade.state.machines['vps-eu']?.desiredCells).toBe(4);
    expect(facade.state.machines['vps-eu']?.orders?.[0]?.slug).toBe(
      'vps-order',
    );
    expect(facade.state.queue?.orders?.[0]?.slug).toBe('local-order');
  });

  it('updates a machine, refreshes its version, and leaves sibling machines untouched', async () => {
    const store = createDashboardStore();
    const client = {
      connected: true,
      url: 'http://127.0.0.1:41234',
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        url: 'http://127.0.0.1:41234',
        eventSeq: 2,
      })),
      disconnect: vi.fn(async () => {}),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(async () => {}),
    };
    const updateServer = vi.fn(async () =>
      ok(
        'gc updated to 0.3.7: /home/user/.local/bin/gc\ngc restarted with 2 cell(s)',
      ),
    );
    const getSnapshot = vi
      .fn<DashboardRepository['getSnapshot']>()
      .mockResolvedValueOnce(ok(snapshotPayload({ version: '0.3.5', seq: 1 })))
      .mockResolvedValueOnce(ok(snapshotPayload({ version: '0.3.6', seq: 1 })))
      .mockResolvedValueOnce(ok(snapshotPayload({ version: '0.3.7', seq: 2 })));
    const repo = createMockRepo({ getSnapshot });
    const facade = createDashboardFacade(
      store,
      repo,
      () => ({ machine: null, cwd: '/repo' }),
      {
        client,
        updateServer,
        getMachines: () => [
          {
            name: 'vps-eu',
            target: 'vps-eu',
            state: 'connected',
            hasGemba: true,
          },
        ],
      },
    );

    await facade.connect(() => {});
    await facade.connectMachine(
      { machine: 'vps-eu', cwd: '/srv/eu' },
      () => {},
    );
    await facade.updateMachine('vps-eu', () => {});

    expect(updateServer).toHaveBeenCalledWith({
      machine: 'vps-eu',
      cwd: '/srv/eu',
    });
    expect(facade.state.notice).toBe('vps-eu updated to 0.3.7');
    expect(facade.state.error).toBeNull();
    expect(facade.state.machines['vps-eu']?.version).toBe('0.3.7');
    expect(facade.state.machines.local?.version).toBe('0.3.5');
    expect(facade.state.busy).toBeNull();
  });

  it('reports already up to date notice and refreshes without reconnecting', async () => {
    const store = createDashboardStore();
    const client = {
      connected: true,
      url: 'http://127.0.0.1:41234',
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        url: 'http://127.0.0.1:41234',
        eventSeq: 1,
      })),
      disconnect: vi.fn(async () => {}),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(async () => {}),
    };
    const runGemba = vi.fn(async () => ok('gc is already up to date (0.3.6)'));
    const repo = createMockRepo({ runGemba });
    const facade = createDashboardFacade(
      store,
      repo,
      () => ({ machine: null, cwd: '/repo' }),
      { client },
    );

    await facade.connect(() => {});
    client.connect.mockClear();

    await facade.updateMachine('local', () => {});

    expect(runGemba).toHaveBeenCalledWith(
      ['update', '--json'],
      UPDATE_TIMEOUT_MS,
    );
    expect(facade.state.notice).toBe(
      'This computer already up to date (0.3.6)',
    );
    expect(facade.state.error).toBeNull();
    expect(client.connect).not.toHaveBeenCalled();
  });

  it('surfaces update failures, busy daemon refusals, and partial restart errors', async () => {
    const store = createDashboardStore();
    const client = {
      connected: true,
      url: 'http://127.0.0.1:41234',
      connect: vi
        .fn()
        .mockResolvedValueOnce({
          status: 'connected' as const,
          url: 'http://127.0.0.1:41234',
          eventSeq: 1,
        })
        .mockResolvedValueOnce({
          status: 'no_daemon' as const,
        }),
      disconnect: vi.fn(async () => {}),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(async () => {}),
    };
    const updateServer = vi
      .fn()
      .mockResolvedValueOnce(
        ok({
          status: 'busy',
          error: 'active cell(s) cell-1 still running',
        }),
      )
      .mockResolvedValueOnce(
        fail('binary updated, server stopped, restart failed'),
      );
    const repo = createMockRepo();
    const facade = createDashboardFacade(
      store,
      repo,
      () => ({ machine: null, cwd: '/repo' }),
      { client, updateServer },
    );

    await facade.connect(() => {});

    await facade.updateMachine('local', () => {});
    expect(facade.state.error).toBe('active cell(s) cell-1 still running');
    expect(facade.state.machines.local?.error).toBe(
      'active cell(s) cell-1 still running',
    );
    expect(facade.state.busy).toBeNull();

    await facade.updateMachine('local', () => {});
    expect(client.connect).toHaveBeenCalledTimes(2);
    expect(facade.state.machines.local?.connection).toEqual({
      state: 'no_daemon',
    });
    expect(facade.state.error).toBe(
      'binary updated, server stopped, restart failed',
    );
    expect(facade.state.machines.local?.error).toBe(
      'binary updated, server stopped, restart failed',
    );
    expect(facade.state.busy).toBeNull();
  });

  it('skips update when target machine is offline or needs_login', async () => {
    const store = createDashboardStore();
    const updateServer = vi.fn(async () => ok());
    const repo = createMockRepo();
    const facade = createDashboardFacade(
      store,
      repo,
      () => ({ machine: 'vps-off', cwd: '/srv/app' }),
      {
        updateServer,
        getMachines: () => [
          {
            name: 'vps-off',
            target: 'vps-off',
            state: 'unreachable',
            why: 'timeout',
            hasGemba: true,
          },
          {
            name: 'vps-auth',
            target: 'vps-auth',
            state: 'needs_login',
            hasGemba: false,
          },
        ],
      },
    );

    await facade.connect(() => {});
    await facade.connectMachine(
      { machine: 'vps-auth', cwd: '/srv/app' },
      () => {},
    );

    await facade.updateMachine('vps-off', () => {});
    await facade.updateMachine('vps-auth', () => {});
    expect(updateServer).not.toHaveBeenCalled();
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
              label: 'genba:order',
              issues: [
                {
                  issueNumber: 9,
                  issueUrl: 'https://github.com/xyashino/gemba/issues/9',
                  slug: 'old',
                  state: 'ready',
                },
              ],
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
    expect(facade.state.selectedSlug).toBe('old-order');
    expect(facade.state.orderDetails['old-order']).toBeDefined();

    facade.selectInboxIssue(9);
    facade.toggleTargetPicker();

    expect(facade.state.selectedSlug).toBeNull();
    expect(facade.state.selectedInboxIssue).toBe(9);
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
    expect(facade.state.selectedInboxIssue).toBeNull();
    expect(facade.state.lastEventSeq).toBeNull();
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

  it('gates offline and needs_login remote machines without calling factory', async () => {
    const store = createDashboardStore();
    const repo = createMockRepo();
    const facade = createDashboardFacade(
      store,
      repo,
      () => ({ machine: 'vps-off', cwd: '/srv/app' }),
      {
        getMachines: () => [
          {
            name: 'vps-off',
            target: 'vps-off',
            state: 'unreachable',
            why: 'connection refused',
            hasGemba: true,
          },
          {
            name: 'vps-auth',
            target: 'vps-auth',
            state: 'needs_login',
            hasGemba: false,
          },
        ],
      },
    );

    await facade.connect(() => {});
    expect(facade.state.connection).toEqual({
      state: 'machine_offline',
      reason: 'connection refused',
    });
    expect(repo.getSnapshot).not.toHaveBeenCalled();

    await facade.selectTarget(
      { machine: 'vps-auth', cwd: '/srv/app' },
      () => {},
    );
    expect(facade.state.connection).toEqual({
      state: 'needs_login',
      command: 'hc machine login vps-auth',
    });
    expect(repo.getSnapshot).not.toHaveBeenCalled();
  });

  it('keeps sibling tunnels connected on target switch and pauses/resumes cleanly', async () => {
    const store = createDashboardStore();
    const repo = createMockRepo();
    const client = {
      connected: true,
      url: 'http://127.0.0.1:41234',
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        url: 'http://127.0.0.1:41234',
        eventSeq: 2,
      })),
      disconnect: vi.fn(async () => {}),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(async () => {}),
    };
    const facade = createDashboardFacade(
      store,
      repo,
      () => ({ machine: 'vps-1', cwd: '/srv/a' }),
      {
        client,
        getMachines: () => [
          {
            name: 'vps-1',
            target: 'vps-1',
            state: 'connected',
            hasGemba: true,
          },
          {
            name: 'vps-2',
            target: 'vps-2',
            state: 'connected',
            hasGemba: true,
          },
        ],
      },
    );

    await facade.connect(() => {});
    expect(client.connect).toHaveBeenCalledWith({
      machine: 'vps-1',
      cwd: '/srv/a',
    });
    expect(facade.state.connection).toEqual({
      state: 'live',
      seq: 2,
      activity: 'streaming',
    });

    await facade.pause(() => {});
    expect(facade.isPaused).toBe(true);
    expect(facade.state.connection).toEqual({
      state: 'live',
      seq: 2,
      activity: 'paused',
    });
    expect(client.disconnect).toHaveBeenCalledWith({
      machine: 'vps-1',
      cwd: '/srv/a',
    });

    await facade.resume(() => {});
    expect(facade.isPaused).toBe(false);
    expect(client.connect).toHaveBeenCalledTimes(2);

    await facade.selectTarget({ machine: 'vps-2', cwd: '/srv/b' }, () => {});
    expect(client.disconnect).toHaveBeenCalledTimes(1);
    expect(client.connect).toHaveBeenLastCalledWith({
      machine: 'vps-2',
      cwd: '/srv/b',
    });
  });

  it('recovers from 401/ECONNREFUSED stream errors by reconnecting with backoff and resuming', async () => {
    const store = createDashboardStore();
    const repo = createMockRepo();
    const sleep = vi.fn(async () => {});
    let capturedError: ((reason: string) => void) | undefined;
    const client = {
      connected: true,
      url: 'http://127.0.0.1:41234',
      connect: vi
        .fn()
        .mockResolvedValueOnce({
          status: 'connected' as const,
          url: 'http://127.0.0.1:41234',
          eventSeq: 4,
        })
        .mockResolvedValueOnce({
          status: 'connected' as const,
          url: 'http://127.0.0.1:41235',
          eventSeq: 6,
        }),
      disconnect: vi.fn(async () => {}),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(
        async (
          _sinceSeq: number,
          handlers: { onRecoverableError: (reason: string) => void },
        ) => {
          capturedError = handlers.onRecoverableError;
        },
      ),
    };
    const facade = createDashboardFacade(
      store,
      repo,
      () => ({ machine: 'vps-1', cwd: '/srv/a' }),
      {
        client,
        sleep,
        getMachines: () => [
          {
            name: 'vps-1',
            target: 'vps-1',
            state: 'connected',
            hasGemba: true,
          },
        ],
      },
    );

    await facade.connect(() => {});
    expect(facade.state.lastEventSeq).toBe(4);
    expect(capturedError).toBeDefined();

    capturedError!('Unauthorized (401)');
    await flushMicrotasks();

    expect(sleep).toHaveBeenCalledWith(
      RECONNECT_BACKOFF_MS,
      expect.any(AbortSignal),
    );
    expect(client.connect).toHaveBeenCalledTimes(2);
    expect(facade.state.connection).toEqual({
      state: 'live',
      seq: 6,
      activity: 'streaming',
    });
  });

  it('caps reconnect attempts with re-entrancy guard and falls back to error', async () => {
    const store = createDashboardStore();
    const repo = createMockRepo();
    const sleep = vi.fn(async () => {});
    let capturedError: ((reason: string) => void) | undefined;
    const client = {
      connected: true,
      url: 'http://127.0.0.1:41234',
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        url: 'http://127.0.0.1:41234',
        eventSeq: 1,
      })),
      disconnect: vi.fn(async () => {}),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(
        async (
          _sinceSeq: number,
          handlers: { onRecoverableError: (reason: string) => void },
        ) => {
          capturedError = handlers.onRecoverableError;
        },
      ),
    };
    const facade = createDashboardFacade(
      store,
      repo,
      () => ({ machine: 'vps-1', cwd: '/srv/a' }),
      {
        client,
        sleep,
        maxReconnectAttempts: 2,
        getMachines: () => [
          {
            name: 'vps-1',
            target: 'vps-1',
            state: 'connected',
            hasGemba: true,
          },
        ],
      },
    );

    await facade.connect(() => {});
    capturedError!('ECONNREFUSED');
    capturedError!('duplicate-ignored');
    await flushMicrotasks();
    expect(sleep).toHaveBeenNthCalledWith(
      1,
      RECONNECT_BACKOFF_MS,
      expect.any(AbortSignal),
    );

    capturedError!('ECONNREFUSED');
    await flushMicrotasks();
    expect(sleep).toHaveBeenNthCalledWith(
      2,
      RECONNECT_BACKOFF_MS * 2,
      expect.any(AbortSignal),
    );

    capturedError!('ECONNREFUSED');
    await flushMicrotasks();
    expect(client.connect).toHaveBeenCalledTimes(3);
    expect(facade.state.error).toBe('ECONNREFUSED');
    expect(facade.state.connection).toEqual({
      state: 'error',
      message: 'ECONNREFUSED',
    });
  });

  it('keeps error state and skips stream when initial refresh fails after tunnel connect', async () => {
    const store = createDashboardStore();
    const getSnapshot = vi
      .fn<DashboardRepository['getSnapshot']>()
      .mockResolvedValueOnce(fail('snapshot boom', 1));
    const repo = createMockRepo({ getSnapshot });
    const client = {
      connected: true,
      url: 'http://127.0.0.1:41234',
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        url: 'http://127.0.0.1:41234',
        eventSeq: 3,
      })),
      disconnect: vi.fn(async () => {}),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(async () => {}),
    };
    const facade = createDashboardFacade(
      store,
      repo,
      () => ({ machine: 'vps-1', cwd: '/srv/a' }),
      {
        client,
        getMachines: () => [
          {
            name: 'vps-1',
            target: 'vps-1',
            state: 'connected',
            hasGemba: true,
          },
        ],
      },
    );

    await facade.connect(() => {});

    expect(facade.state.error).toBe('snapshot boom');
    expect(facade.state.connection).toEqual({
      state: 'error',
      message: 'snapshot boom',
    });
    expect(client.subscribeEvents).not.toHaveBeenCalled();
  });

  it('disconnects active stream, transitions to disconnected, and calls client disconnect', async () => {
    const store = createDashboardStore();
    const repo = createMockRepo();
    let streamSignal: AbortSignal | undefined;
    const client = {
      connected: true,
      url: 'http://127.0.0.1:41234',
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        url: 'http://127.0.0.1:41234',
        eventSeq: 2,
      })),
      disconnect: vi.fn(async () => {}),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(
        async (_sinceSeq: number, _handlers: unknown, signal: AbortSignal) => {
          streamSignal = signal;
        },
      ),
    };
    const notify = vi.fn();
    const facade = createDashboardFacade(
      store,
      repo,
      () => ({ machine: 'vps-1', cwd: '/srv/a' }),
      {
        client,
        getMachines: () => [
          {
            name: 'vps-1',
            target: 'vps-1',
            state: 'connected',
            hasGemba: true,
          },
        ],
      },
    );

    await facade.connect(notify);
    expect(streamSignal?.aborted).toBe(false);

    await facade.disconnect(notify);

    expect(streamSignal?.aborted).toBe(true);
    expect(facade.state.connection).toEqual({ state: 'disconnected' });
    expect(client.disconnect).toHaveBeenCalledWith({
      machine: 'vps-1',
      cwd: '/srv/a',
    });
  });

  it('auto-syncs open delivered PRs on refresh and reloads snapshot when PRs merge', async () => {
    const store = createDashboardStore();
    const getSnapshot = vi
      .fn<DashboardRepository['getSnapshot']>()
      .mockResolvedValueOnce(
        ok(
          snapshotPayload({
            seq: 1,
            queue: {
              desired: 2,
              cells: [{ cellId: 'cell-1', state: 'idle' }],
              orders: [
                {
                  slug: 'add-feature',
                  status: 'delivered',
                  prNumber: 42,
                  prOutcome: 'open',
                },
              ],
            },
          }),
        ),
      )
      .mockResolvedValueOnce(
        ok(
          snapshotPayload({
            seq: 2,
            queue: {
              desired: 2,
              cells: [{ cellId: 'cell-1', state: 'idle' }],
              orders: [
                {
                  slug: 'add-feature',
                  status: 'merged',
                  prNumber: 42,
                  prOutcome: 'merged',
                },
              ],
            },
          }),
        ),
      );
    const syncPrs = vi
      .fn<DashboardRepository['syncPrs']>()
      .mockResolvedValueOnce(
        ok({
          updated: [{ slug: 'add-feature', status: 'merged' }],
          open: [],
          stacked: [],
          skipped: [],
        }),
      );
    const repo = createMockRepo({ getSnapshot, syncPrs });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.refresh(() => {});
    await flushMicrotasks();

    expect(syncPrs).toHaveBeenCalledTimes(1);
    expect(getSnapshot).toHaveBeenCalledTimes(2);
    expect(facade.state.queue?.orders?.[0]?.status).toBe('merged');
  });

  it('skips PR sync when no delivered order has an open PR', async () => {
    const store = createDashboardStore();
    const getSnapshot = vi
      .fn<DashboardRepository['getSnapshot']>()
      .mockResolvedValueOnce(
        ok(
          snapshotPayload({
            seq: 1,
            queue: {
              desired: 1,
              cells: [],
              orders: [
                { slug: 'local-only', status: 'delivered', prNumber: null },
                { slug: 'already-merged', status: 'merged', prNumber: 7 },
              ],
            },
          }),
        ),
      );
    const syncPrs = vi.fn<DashboardRepository['syncPrs']>(async () =>
      ok({ updated: [], open: [], stacked: [], skipped: [] }),
    );
    const repo = createMockRepo({ getSnapshot, syncPrs });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.refresh(() => {});
    await flushMicrotasks();

    expect(syncPrs).not.toHaveBeenCalled();
  });

  it('keeps only one detail panel selected between orders and inbox issues', async () => {
    const store = createDashboardStore();
    const repo = createMockRepo();
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    facade.selectInboxIssue(21);
    expect(facade.state.selectedInboxIssue).toBe(21);
    expect(facade.state.selectedSlug).toBeNull();

    await facade.toggleOrder('add-feature', () => {});
    expect(facade.state.selectedSlug).toBe('add-feature');
    expect(facade.state.selectedInboxIssue).toBeNull();

    facade.selectInboxIssue(21);
    expect(facade.state.selectedInboxIssue).toBe(21);
    expect(facade.state.selectedSlug).toBeNull();

    facade.selectInboxIssue(21);
    expect(facade.state.selectedInboxIssue).toBeNull();
  });

  it('prunes selected inbox issue when removed from refreshed inbox', async () => {
    const store = createDashboardStore();
    const getSnapshot = vi
      .fn<DashboardRepository['getSnapshot']>()
      .mockResolvedValueOnce(
        ok(
          snapshotPayload({
            seq: 1,
            inbox: {
              lines: ['standard'],
              label: 'genba:order',
              issues: [
                {
                  issueNumber: 21,
                  issueUrl: 'https://github.com/xyashino/gemba/issues/21',
                  slug: 'updated-issue',
                  state: 'updated',
                },
              ],
            },
          }),
        ),
      )
      .mockResolvedValueOnce(
        ok(
          snapshotPayload({
            seq: 2,
            inbox: {
              lines: ['standard'],
              label: 'genba:order',
              issues: [],
            },
          }),
        ),
      );
    const repo = createMockRepo({ getSnapshot });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.refresh(() => {});
    facade.selectInboxIssue(21);
    expect(facade.state.selectedInboxIssue).toBe(21);

    await facade.refresh(() => {}, { forceSnapshot: true });
    expect(facade.state.selectedInboxIssue).toBeNull();
  });

  it('refreshes inbox on unchanged snapshot once INBOX_REFRESH_MS elapses', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      const store = createDashboardStore();
      const getSnapshot = vi
        .fn<DashboardRepository['getSnapshot']>()
        .mockResolvedValueOnce(ok(snapshotPayload({ seq: 5 })))
        .mockResolvedValueOnce(ok({ unchanged: true, seq: 5 }))
        .mockResolvedValueOnce(ok({ unchanged: true, seq: 5 }));
      const getInbox = vi.fn<DashboardRepository['getInbox']>(async () =>
        ok({
          lines: ['standard', 'fast'],
          label: 'genba:order',
          issues: [
            {
              issueNumber: 99,
              issueUrl: 'https://github.com/xyashino/genba/issues/99',
              slug: 'brand-new-issue',
              state: 'ready',
            },
          ],
        }),
      );
      const repo = createMockRepo({ getSnapshot, getInbox });
      const notify = vi.fn();
      const facade = createDashboardFacade(store, repo, () => ({
        machine: null,
        cwd: '/repo',
      }));

      await facade.refresh(notify);
      await flushMicrotasks();
      expect(getInbox).not.toHaveBeenCalled();
      expect(facade.state.inbox?.issues?.map((i) => i.issueNumber)).toEqual([
        12,
      ]);

      facade.selectInboxIssue(12);
      nowSpy.mockReturnValue(1_000_000 + INBOX_REFRESH_MS - 1);
      await facade.refresh(notify);
      await flushMicrotasks();
      expect(getInbox).not.toHaveBeenCalled();
      expect(facade.state.selectedInboxIssue).toBe(12);

      nowSpy.mockReturnValue(1_000_000 + INBOX_REFRESH_MS);
      await facade.refresh(notify);
      await flushMicrotasks();
      expect(getInbox).toHaveBeenCalledTimes(1);
      expect(facade.state.inbox?.issues?.map((i) => i.issueNumber)).toEqual([
        99,
      ]);
      expect(facade.state.selectedInboxIssue).toBeNull();
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('bypasses inbox throttle on forced refresh when snapshot is unchanged', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(2_000_000);
    try {
      const store = createDashboardStore();
      const getSnapshot = vi
        .fn<DashboardRepository['getSnapshot']>()
        .mockResolvedValueOnce(ok(snapshotPayload({ seq: 8 })))
        .mockResolvedValueOnce(ok({ unchanged: true, seq: 8 }))
        .mockResolvedValueOnce(ok({ unchanged: true, seq: 8 }));
      const getInbox = vi.fn<DashboardRepository['getInbox']>(async () =>
        ok({
          lines: ['standard'],
          label: 'genba:order',
          issues: [
            {
              issueNumber: 105,
              issueUrl: 'https://github.com/xyashino/genba/issues/105',
              slug: 'forced-issue',
              state: 'ready',
            },
          ],
        }),
      );
      const repo = createMockRepo({ getSnapshot, getInbox });
      const facade = createDashboardFacade(store, repo, () => ({
        machine: null,
        cwd: '/repo',
      }));

      await facade.refresh(() => {});
      await flushMicrotasks();
      expect(getInbox).not.toHaveBeenCalled();

      await facade.refresh(() => {});
      await flushMicrotasks();
      expect(getInbox).not.toHaveBeenCalled();

      await facade.refresh(() => {}, { forceChecks: true });
      await flushMicrotasks();
      expect(getInbox).toHaveBeenCalledTimes(1);
      expect(facade.state.inbox?.issues?.map((i) => i.issueNumber)).toEqual([
        105,
      ]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('ignores stale in-flight getInbox responses after target switch', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(3_000_000);
    try {
      const store = createDashboardStore();
      let resolveOldInbox: (res: ExecResult | null) => void = () => {};
      const getSnapshot = vi
        .fn<DashboardRepository['getSnapshot']>()
        .mockResolvedValueOnce(ok({ unchanged: true, seq: 1 }))
        .mockResolvedValueOnce(
          ok(
            snapshotPayload({
              seq: 2,
              inbox: {
                lines: ['standard'],
                label: 'genba:order',
                issues: [
                  {
                    issueNumber: 50,
                    issueUrl: 'https://github.com/xyashino/genba/issues/50',
                    slug: 'new-target-issue',
                    state: 'ready',
                  },
                ],
              },
            }),
          ),
        );
      const getInbox = vi
        .fn<DashboardRepository['getInbox']>()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveOldInbox = resolve;
            }),
        );
      const repo = createMockRepo({ getSnapshot, getInbox });
      const facade = createDashboardFacade(store, repo, () => ({
        machine: null,
        cwd: '/old-repo',
      }));

      await facade.refresh(() => {});
      expect(getInbox).toHaveBeenCalledTimes(1);

      await facade.selectTarget(
        { machine: 'remote-x', cwd: '/new-repo' },
        () => {},
      );
      resolveOldInbox(
        ok({
          lines: ['standard'],
          label: 'genba:order',
          issues: [
            {
              issueNumber: 1,
              issueUrl: 'https://github.com/xyashino/genba/issues/1',
              slug: 'stale-target-issue',
              state: 'ready',
            },
          ],
        }),
      );
      await flushMicrotasks();

      expect(facade.state.inbox?.issues?.map((i) => i.issueNumber)).toEqual([
        50,
      ]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('refreshes open PRs on unchanged snapshot cadence and ignores stale responses after target switch', async () => {
    let now = 100_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const store = createDashboardStore();
      let resolveOldPrs: (res: ExecResult | null) => void = () => {};
      const getSnapshot = vi
        .fn<DashboardRepository['getSnapshot']>()
        .mockResolvedValueOnce(ok(snapshotPayload({ seq: 1 })))
        .mockResolvedValueOnce(ok({ unchanged: true, seq: 1 }))
        .mockResolvedValueOnce(ok({ unchanged: true, seq: 1 }))
        .mockResolvedValueOnce(ok(snapshotPayload({ seq: 2 })));
      const getOpenPrs = vi
        .fn<DashboardRepository['getOpenPrs']>()
        .mockResolvedValueOnce(
          ok([
            {
              number: 101,
              url: 'https://github.com/xyashino/gemba/pull/101',
              title: 'Initial PR',
              state: 'open',
              isDraft: false,
              mergeable: 'mergeable',
              headBranch: 'feat/a',
              baseBranch: 'main',
              updatedAt: '2026-12-31T00:00:00Z',
              orderSlug: null,
              orderStatus: null,
            },
          ]),
        )
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveOldPrs = resolve;
            }),
        )
        .mockResolvedValueOnce(
          ok([
            {
              number: 202,
              url: 'https://github.com/xyashino/gemba/pull/202',
              title: 'New target PR',
              state: 'open',
              isDraft: false,
              mergeable: 'mergeable',
              headBranch: 'feat/b',
              baseBranch: 'main',
              updatedAt: '2026-12-31T00:00:00Z',
              orderSlug: null,
              orderStatus: null,
            },
          ]),
        );
      const repo = createMockRepo({ getSnapshot, getOpenPrs });
      const facade = createDashboardFacade(store, repo, () => ({
        machine: null,
        cwd: '/repo',
      }));

      await facade.refresh(() => {});
      await flushMicrotasks();
      expect(getOpenPrs).toHaveBeenCalledTimes(1);
      expect(facade.state.openPrs.map((pr) => pr.number)).toEqual([101]);

      now += OPEN_PRS_REFRESH_MS - 1;
      await facade.refresh(() => {});
      expect(getOpenPrs).toHaveBeenCalledTimes(1);

      now += 1;
      await facade.refresh(() => {});
      expect(getOpenPrs).toHaveBeenCalledTimes(2);

      await facade.selectTarget({ machine: 'vps-2', cwd: '/repo-2' }, () => {});
      resolveOldPrs(
        ok([
          {
            number: 999,
            url: 'https://github.com/xyashino/gemba/pull/999',
            title: 'Stale PR',
            state: 'open',
            isDraft: false,
            mergeable: 'mergeable',
            headBranch: 'feat/stale',
            baseBranch: 'main',
            updatedAt: '2026-12-31T00:00:00Z',
            orderSlug: null,
            orderStatus: null,
          },
        ]),
      );
      await flushMicrotasks();

      expect(facade.state.openPrs.map((pr) => pr.number)).toEqual([202]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('opens external PR preview using numeric prNumber and skips local order detail load', async () => {
    const store = createDashboardStore();
    const getPrView = vi.fn<DashboardRepository['getPrView']>(async () =>
      ok({
        pr: {
          number: 77,
          title: 'Human PR',
          state: 'open',
          isDraft: false,
          mergeable: 'mergeable',
          url: 'https://github.com/xyashino/gemba/pull/77',
          files: [],
        },
      }),
    );
    const getOrderDetail = vi.fn<DashboardRepository['getOrderDetail']>(
      async () => ok({ steps: [] }),
    );
    const repo = createMockRepo({ getPrView, getOrderDetail });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));
    store.state.openPrs = [
      {
        number: 77,
        url: 'https://github.com/xyashino/gemba/pull/77',
        title: 'Human PR',
        state: 'open',
        isDraft: false,
        mergeable: 'mergeable',
        headBranch: 'patch-1',
        baseBranch: 'main',
        updatedAt: '2026-12-31T00:00:00Z',
        orderSlug: null,
        orderStatus: null,
      },
    ];

    await facade.toggleOrder('pr-77', () => {});
    expect(getOrderDetail).not.toHaveBeenCalled();

    await facade.openPrPreview(
      {
        slug: 'pr-77',
        status: 'delivered',
        prNumber: 77,
        prUrl: 'https://github.com/xyashino/gemba/pull/77',
        isExternalPr: true,
      },
      () => {},
    );
    expect(getPrView).toHaveBeenCalledWith('77');
    expect(facade.state.prPreview?.isExternalPr).toBe(true);
    expect(facade.state.prPreview?.prNumber).toBe(77);
  });
});
