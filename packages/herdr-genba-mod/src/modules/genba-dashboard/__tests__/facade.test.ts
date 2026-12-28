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
  getDoctor: vi.fn(async () =>
    ok([{ level: 'ok', name: 'config', detail: 'genba (configVersion 1)' }]),
  ),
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

  it('parses failing doctor checks when genba doctor exits with code 1', async () => {
    const store = createDashboardStore();
    const getDoctor = vi.fn<DashboardRepository['getDoctor']>(async () => ({
      code: 1,
      stdout: JSON.stringify([
        { level: 'ok', name: 'config', detail: 'genba (configVersion 1)' },
        { level: 'warn', name: 'memory', detail: 'stale index' },
        { level: 'fail', name: 'github login', detail: 'not authenticated' },
      ]),
      stderr: '',
    }));
    const repo = createMockRepo({ getDoctor });
    const notify = vi.fn();
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.refreshDoctor(notify);

    expect(facade.state.loadingDoctor).toBe(false);
    expect(facade.state.error).toBeNull();
    expect(facade.state.doctor).toEqual({
      checks: [
        { level: 'ok', name: 'config', detail: 'genba (configVersion 1)' },
        { level: 'warn', name: 'memory', detail: 'stale index' },
        { level: 'fail', name: 'github login', detail: 'not authenticated' },
      ],
      okCount: 1,
      warnCount: 1,
      failCount: 1,
    });
    expect(notify).toHaveBeenCalled();
  });

  it('reports error when doctor exits unexpectedly or returns invalid JSON', async () => {
    const store = createDashboardStore();
    const getDoctor = vi
      .fn<DashboardRepository['getDoctor']>()
      .mockResolvedValueOnce(fail('command crashed', 2))
      .mockResolvedValueOnce({ code: 1, stdout: 'invalid-json', stderr: '' })
      .mockResolvedValueOnce(
        ok([{ level: 'ok', name: 'version', detail: '0.1.1' }]),
      );
    const repo = createMockRepo({ getDoctor });
    const facade = createDashboardFacade(store, repo, () => ({
      machine: null,
      cwd: '/repo',
    }));

    await facade.refreshDoctor(() => {});
    expect(facade.state.error).toBe('command crashed');
    expect(facade.state.doctor).toBeNull();

    await facade.refreshDoctor(() => {});
    expect(facade.state.error).toBe(
      'Failed to parse genba doctor --json output',
    );

    await facade.refreshDoctor(() => {});
    expect(facade.state.error).toBeNull();
    expect(facade.state.doctor?.okCount).toBe(1);
  });
});
