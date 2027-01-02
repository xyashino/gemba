import { describe, expect, it, vi } from 'vitest';
import type { ExecResult } from 'herdr';
import { RECONNECT_BACKOFF_MS } from '../configuration/constraints.ts';
import { createConnectionController } from '../core/connection-controller.ts';
import {
  allIncidents,
  allOrders,
  createDashboardStore,
  localMachine,
  onlineCount,
  vpsMachines,
} from '../core/store.ts';
import type {
  EventStreamHandlers,
  GembaClient,
} from '../integration/gemba-client.ts';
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

const snapshotJson = (seq: number) =>
  ok({
    version: '0.2.0',
    seq,
    queue: { desired: 1, cells: [], orders: [] },
    inbox: { lines: ['standard'], issues: [] },
    incidents: [],
    stats: { totals: { orders: 0, jobs: 0 } },
    activity: [],
  });

const flushMicrotasks = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

const createMockRepo = (
  overrides: Partial<DashboardRepository> = {},
): DashboardRepository => ({
  runGemba: vi.fn(async () => ok()),
  getChecks: vi.fn(async () => ok([])),
  getInbox: vi.fn(async () => ok({ lines: ['standard'], issues: [] })),
  getOpenPrs: vi.fn(async () => ok([])),
  syncPrs: vi.fn(async () => ok({ updated: [] })),
  getSnapshot: vi.fn(async () => snapshotJson(1)),
  getOrderDetail: vi.fn(async () => ok({ steps: [] })),
  getPrView: vi.fn(async () =>
    ok({ pr: { number: 1, title: 'T', state: 'open' } }),
  ),
  mergePr: vi.fn(async () => ok()),
  rebasePr: vi.fn(async () => ok({ entries: [] })),
  pullRepo: vi.fn(async () => ok()),
  openUrl: vi.fn(async () => ok()),
  ...overrides,
});

describe('connection controller', () => {
  it('connects, refreshes, starts SSE stream, and applies live events and snapshots', async () => {
    const store = createDashboardStore();
    const repo = createMockRepo();
    let handlers: EventStreamHandlers | undefined;
    const client: GembaClient = {
      connected: true,
      url: 'http://127.0.0.1:41000',
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        url: 'http://127.0.0.1:41000',
        eventSeq: 2,
      })),
      disconnect: vi.fn(async () => {}),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(async (_since, h) => {
        handlers = h;
      }),
    };
    const markPendingRefresh = vi.fn();
    const controller = createConnectionController(store, repo, {
      client,
      currentTarget: () => ({ machine: null, cwd: '/repo' }),
      markPendingRefresh,
      refreshRuntime: { markPendingRefresh },
    });

    await controller.connect(() => {});

    expect(store.state.connection).toEqual({
      state: 'live',
      seq: 2,
      activity: 'streaming',
    });
    expect(client.subscribeEvents).toHaveBeenCalledTimes(1);

    handlers?.onEvent(3, {
      timestamp: '2026-12-28T10:00:00.000Z',
      kind: 'agent_turn',
      cellId: 'cell-1',
      summary: 'running',
    });
    expect(store.state.lastEventSeq).toBe(3);
    expect(store.state.activity[0]?.kind).toBe('agent_turn');

    handlers?.onSnapshot?.(
      JSON.stringify({
        seq: 5,
        queue: { desired: 2, cells: [], orders: [] },
      }),
    );
    expect(store.state.lastEventSeq).toBe(5);
    expect(store.state.queue?.desired).toBe(2);
  });

  it('handles no_daemon, connect error, and initial refresh failure without starting stream', async () => {
    const store = createDashboardStore();
    const client: GembaClient = {
      connected: false,
      url: null,
      connect: vi
        .fn()
        .mockResolvedValueOnce({ status: 'no_daemon' as const })
        .mockResolvedValueOnce({ status: 'error' as const, message: 'boom' })
        .mockResolvedValueOnce({
          status: 'connected' as const,
          url: 'http://127.0.0.1:41000',
          eventSeq: 1,
        }),
      disconnect: vi.fn(async () => {}),
      send: vi.fn(async () => ({
        ok: false as const,
        recoverable: true,
        reason: 'down',
      })),
      subscribeEvents: vi.fn(async () => {}),
    };
    const repo = createMockRepo({
      getSnapshot: vi.fn(async () => fail('snapshot failed', 1)),
    });
    const controller = createConnectionController(store, repo, {
      client,
      currentTarget: () => ({ machine: null, cwd: '/repo' }),
      markPendingRefresh: vi.fn(),
      refreshRuntime: {},
    });

    await controller.connect(() => {});
    expect(store.state.connection).toEqual({ state: 'no_daemon' });

    await controller.connect(() => {});
    expect(store.state.connection).toEqual({ state: 'error', message: 'boom' });

    await controller.connect(() => {});
    expect(store.state.connection).toEqual({
      state: 'error',
      message: 'snapshot failed',
    });
    expect(client.subscribeEvents).not.toHaveBeenCalled();
  });

  it('pauses, resumes, disconnects, and gates offline or needs_login machines', async () => {
    const store = createDashboardStore();
    const repo = createMockRepo();
    let machineState: 'unreachable' | 'needs_login' | 'connected' =
      'unreachable';
    const client: GembaClient = {
      connected: true,
      url: 'http://127.0.0.1:41000',
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        url: 'http://127.0.0.1:41000',
        eventSeq: 1,
      })),
      disconnect: vi.fn(async () => {}),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(async () => {}),
    };
    const controller = createConnectionController(store, repo, {
      client,
      currentTarget: () => ({ machine: 'vps', cwd: '/srv/repo' }),
      getMachines: () => [
        {
          name: 'vps',
          target: 'vps',
          state: machineState,
          hasGemba: true,
        },
      ],
      markPendingRefresh: vi.fn(),
      refreshRuntime: {},
    });

    await controller.connect(() => {});
    expect(store.state.connection.state).toBe('machine_offline');
    expect(client.connect).not.toHaveBeenCalled();

    machineState = 'needs_login';
    await controller.connect(() => {});
    expect(store.state.connection.state).toBe('needs_login');

    machineState = 'connected';
    await controller.connect(() => {});
    expect(store.state.connection.state).toBe('live');

    await controller.pause(() => {});
    expect(controller.isPaused).toBe(true);
    expect(store.state.connection).toEqual({
      state: 'live',
      seq: 1,
      activity: 'paused',
    });

    await controller.resume(() => {});
    expect(controller.isPaused).toBe(false);
    expect(store.state.connection).toEqual({
      state: 'live',
      seq: 1,
      activity: 'streaming',
    });

    await controller.disconnect(() => {});
    expect(store.state.connection).toEqual({ state: 'disconnected' });
  });

  it('caps reconnect attempts with backoff and ignores stale target events', async () => {
    const store = createDashboardStore();
    const repo = createMockRepo();
    const sleep = vi.fn(async () => {});
    let handlers: EventStreamHandlers | undefined;
    const client: GembaClient = {
      connected: true,
      url: 'http://127.0.0.1:41000',
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        url: 'http://127.0.0.1:41000',
        eventSeq: 1,
      })),
      disconnect: vi.fn(async () => {}),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(async (_since, h) => {
        handlers = h;
      }),
    };
    const controller = createConnectionController(store, repo, {
      client,
      sleep,
      maxReconnectAttempts: 1,
      reconnectBackoffMs: RECONNECT_BACKOFF_MS,
      currentTarget: () => ({ machine: null, cwd: '/repo' }),
      markPendingRefresh: vi.fn(),
      refreshRuntime: {},
    });

    await controller.connect(() => {});
    const staleHandlers = handlers!;

    staleHandlers.onRecoverableError('ECONNREFUSED');
    await flushMicrotasks();
    expect(sleep).toHaveBeenCalledWith(
      RECONNECT_BACKOFF_MS,
      expect.any(AbortSignal),
    );

    handlers?.onRecoverableError('ECONNREFUSED');
    await flushMicrotasks();
    expect(store.state.connection).toEqual({
      state: 'error',
      message: 'ECONNREFUSED',
    });

    store.state.targetGeneration += 1;
    staleHandlers.onEvent(99, {
      timestamp: '2026-12-28T10:00:00.000Z',
      kind: 'stale_event',
      cellId: 'cell-1',
      summary: 'ignored',
    });
    expect(store.state.lastEventSeq).toBe(1);
  });

  it('isolates an offline VPS while local and another VPS remain live with ordered selectors', async () => {
    const store = createDashboardStore();
    const streams = new Map<string, EventStreamHandlers>();
    const sinceByMachine = new Map<string, number[]>();
    const connectedSet = new Set<string>();
    const client: GembaClient = {
      get connected() {
        return connectedSet.size > 0;
      },
      url: null,
      connectedFor: (id) => connectedSet.has(id),
      urlFor: (id) =>
        connectedSet.has(id) ? `http://127.0.0.1:41000/${id}` : null,
      connect: vi.fn(async (target) => {
        const id = target.machine ? target.machine.toLowerCase() : 'local';
        connectedSet.add(id);
        return {
          status: 'connected' as const,
          url: `http://127.0.0.1:41000/${id}`,
          eventSeq: id === 'local' ? 1 : 10,
        };
      }),
      disconnect: vi.fn(async (target) => {
        if (!target) {
          connectedSet.clear();
          return;
        }
        connectedSet.delete(
          target.machine ? target.machine.toLowerCase() : 'local',
        );
      }),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(async (sinceSeq, h, _signal, machineId) => {
        const id = machineId ?? 'local';
        streams.set(id, h);
        const list = sinceByMachine.get(id) ?? [];
        list.push(sinceSeq);
        sinceByMachine.set(id, list);
      }),
    };
    const repo = createMockRepo({
      getSnapshot: vi.fn(async (opts) => {
        const id = opts.machineId ?? 'local';
        return ok({
          seq: id === 'local' ? 2 : 12,
          health: {
            host: id,
            version: id === 'local' ? '1.0.0' : '1.1.0',
            desired: 1,
            cells: [{ cellId: `cell-${id}`, state: 'running' }],
          },
          projects: [
            {
              id: `proj-${id}`,
              name: `repo-${id}`,
              adapter: 'git-forge',
              rootPath: `/srv/${id}`,
              maxCells: 2,
            },
          ],
          orders: [{ slug: `order-${id}`, status: 'running' }],
          incidents: id === 'vps-z' ? [{ id: 'inc-z', reason: 'stuck' }] : [],
          stats: { totals: { orders: 1, jobs: 1 } },
          activity: [],
        });
      }),
    });

    const controller = createConnectionController(store, repo, {
      client,
      currentTarget: () => ({ machine: null, cwd: '/local' }),
      getMachines: () => [
        {
          name: 'vps-z',
          target: 'vps-z',
          state: 'connected',
          hasGemba: true,
        },
        {
          name: 'vps-off',
          target: 'vps-off',
          state: 'unreachable',
          why: 'ssh timeout',
          hasGemba: true,
        },
      ],
      markPendingRefresh: vi.fn(),
      refreshRuntime: {},
    });

    await controller.syncTargets(
      [
        { machine: null, cwd: '/local' },
        { machine: 'vps-z', cwd: '/srv/z' },
        { machine: 'vps-off', cwd: '/srv/off' },
      ],
      () => {},
    );

    expect(localMachine(store.state)?.connection.state).toBe('live');
    expect(localMachine(store.state)?.version).toBe('1.0.0');
    expect(localMachine(store.state)?.projects[0]?.id).toBe('proj-local');

    const vpsList = vpsMachines(store.state);
    expect(vpsList.map((m) => m.id)).toEqual(['vps-off', 'vps-z']);
    expect(store.state.machines['vps-off']?.connection).toEqual({
      state: 'machine_offline',
      reason: 'ssh timeout',
    });
    expect(store.state.machines['vps-z']?.connection.state).toBe('live');
    expect(store.state.machines['vps-z']?.version).toBe('1.1.0');
    expect(onlineCount(store.state)).toBe(2);
    expect(allOrders(store.state).map((o) => o.slug)).toEqual([
      'order-local',
      'order-vps-z',
    ]);
    expect(allIncidents(store.state).map((i) => i.id)).toEqual(['inc-z']);

    streams.get('vps-z')?.onEvent(15, {
      timestamp: '2026-12-28T10:00:00.000Z',
      kind: 'agent_turn',
      cellId: 'cell-vps-z',
      summary: 'running',
    });
    expect(store.state.machines['vps-z']?.lastEventSeq).toBe(15);
    expect(store.state.machines['local']?.lastEventSeq).toBe(2);

    await controller.pause(() => {});
    expect(store.state.machines['local']?.connection).toEqual({
      state: 'live',
      seq: 2,
      activity: 'paused',
    });
    expect(store.state.machines['vps-z']?.connection).toEqual({
      state: 'live',
      seq: 15,
      activity: 'paused',
    });

    await controller.resume(() => {});
    expect(sinceByMachine.get('local')?.at(-1)).toBe(2);
    expect(sinceByMachine.get('vps-z')?.at(-1)).toBe(15);
  });

  it('reconnects a failing VPS independently without tearing down local', async () => {
    const store = createDashboardStore();
    const repo = createMockRepo();
    const sleep = vi.fn(async () => {});
    const streams = new Map<string, EventStreamHandlers>();
    const client: GembaClient = {
      connected: true,
      url: 'http://127.0.0.1:41000',
      connect: vi.fn(async (target) => ({
        status: 'connected' as const,
        url: `http://127.0.0.1:41000/${target.machine ?? 'local'}`,
        eventSeq: 1,
      })),
      disconnect: vi.fn(async () => {}),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(async (_since, h, _signal, machineId) => {
        streams.set(machineId ?? 'local', h);
      }),
    };
    const controller = createConnectionController(store, repo, {
      client,
      sleep,
      maxReconnectAttempts: 1,
      reconnectBackoffMs: RECONNECT_BACKOFF_MS,
      currentTarget: () => ({ machine: null, cwd: '/local' }),
      markPendingRefresh: vi.fn(),
      refreshRuntime: {},
    });

    await controller.syncTargets(
      [
        { machine: null, cwd: '/local' },
        { machine: 'vps-a', cwd: '/srv/a' },
      ],
      () => {},
    );

    streams.get('vps-a')?.onRecoverableError('ECONNREFUSED');
    await flushMicrotasks();
    streams.get('vps-a')?.onRecoverableError('ECONNREFUSED');
    await flushMicrotasks();

    expect(store.state.machines['vps-a']?.connection).toEqual({
      state: 'error',
      message: 'ECONNREFUSED',
    });
    expect(store.state.machines['local']?.connection.state).toBe('live');
    expect(onlineCount(store.state)).toBe(1);
  });

  it('passes active target machineId on refresh without contaminating sibling machines', async () => {
    const store = createDashboardStore();
    store.state.selectedTarget = { machine: 'vps-a', cwd: '/srv/a' };
    const getSnapshot = vi.fn<DashboardRepository['getSnapshot']>(
      async (opts) => {
        const id = opts.machineId ?? 'local';
        return ok({
          seq: id === 'vps-a' ? 7 : 99,
          health: {
            host: id,
            version: id === 'vps-a' ? '2.0.0' : '9.9.9',
            desired: 1,
            cells: [],
          },
          orders: [{ slug: `order-${id}`, status: 'running' }],
          incidents: [],
          stats: { totals: { orders: 1, jobs: 1 } },
          activity: [],
        });
      },
    );
    const repo = createMockRepo({ getSnapshot });
    const client: GembaClient = {
      connected: true,
      url: 'http://127.0.0.1:41000/vps-b',
      connectedFor: (id) => id === 'vps-a' || id === 'vps-b',
      connect: vi.fn(async (target) => ({
        status: 'connected' as const,
        url: `http://127.0.0.1:41000/${target.machine ?? 'local'}`,
        eventSeq: 1,
      })),
      disconnect: vi.fn(async () => {}),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(async () => {}),
    };
    const controller = createConnectionController(store, repo, {
      client,
      currentTarget: () => ({ machine: 'vps-a', cwd: '/srv/a' }),
      markPendingRefresh: vi.fn(),
      refreshRuntime: {},
    });

    await controller.syncTargets(
      [
        { machine: 'vps-a', cwd: '/srv/a' },
        { machine: 'vps-b', cwd: '/srv/b' },
      ],
      () => {},
    );
    getSnapshot.mockClear();

    await controller.refresh(() => {}, { forceSnapshot: true });

    expect(getSnapshot).toHaveBeenCalledTimes(1);
    expect(getSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ machineId: 'vps-a' }),
    );
    expect(store.state.machines['vps-a']?.version).toBe('2.0.0');
    expect(store.state.machines['vps-a']?.lastEventSeq).toBe(7);
    expect(store.state.machines['vps-b']?.version).toBe('9.9.9');
    expect(store.state.machines['vps-b']?.lastEventSeq).toBe(99);
    expect(store.state.machines['local']?.version).toBe('9.9.9');
    expect(store.state.machines['local']?.lastEventSeq).toBe(99);
  });

  it('reconciles genba_2 going unreachable and back without affecting local or genba_1', async () => {
    const store = createDashboardStore();
    const connectedSet = new Set<string>();
    let machines: Array<{
      name: string;
      host: string;
      target: string;
      state: 'connected' | 'unreachable';
      why?: string;
      hasGemba: boolean;
    }> = [
      {
        name: 'genba_1',
        host: 'factory-vps',
        target: 'factory-vps',
        state: 'connected',
        hasGemba: true,
      },
      {
        name: 'genba_2',
        host: 'backup-vps',
        target: 'backup-vps',
        state: 'unreachable',
        why: 'ssh: Connection timed out',
        hasGemba: true,
      },
    ];
    const client: GembaClient = {
      get connected() {
        return connectedSet.size > 0;
      },
      url: null,
      connectedFor: (id) => connectedSet.has(id),
      connect: vi.fn(async (target) => {
        const id = target.machine ? target.machine.toLowerCase() : 'local';
        connectedSet.add(id);
        return {
          status: 'connected' as const,
          url: `http://127.0.0.1:41000/${id}`,
          eventSeq: 1,
        };
      }),
      disconnect: vi.fn(async (target) => {
        if (target) {
          connectedSet.delete(
            target.machine ? target.machine.toLowerCase() : 'local',
          );
        }
      }),
      send: vi.fn(async () => ({ ok: true as const, status: 200, body: '{}' })),
      subscribeEvents: vi.fn(async () => {}),
    };
    const repo = createMockRepo({
      getSnapshot: vi.fn(async () =>
        ok({
          seq: 2,
          health: { desired: 0, cells: [] },
          orders: [],
          incidents: [],
          stats: { totals: { orders: 0, jobs: 0 } },
          activity: [],
        }),
      ),
    });
    const controller = createConnectionController(store, repo, {
      client,
      currentTarget: () => ({ machine: null, cwd: '/local' }),
      getMachines: () => machines,
      markPendingRefresh: vi.fn(),
      refreshRuntime: {},
    });

    await controller.syncTargets(
      [
        { machine: null, cwd: '/local' },
        { machine: 'genba_1', cwd: null },
        { machine: 'genba_2', cwd: null },
      ],
      () => {},
    );

    expect(store.state.machines['local']?.connection.state).toBe('live');
    expect(store.state.machines['genba_1']?.connection.state).toBe('live');
    expect(store.state.machines['genba_1']?.host).toBe('factory-vps');
    expect(store.state.machines['genba_2']?.host).toBe('backup-vps');
    expect(store.state.machines['genba_2']?.connection).toEqual({
      state: 'machine_offline',
      reason: 'ssh: Connection timed out',
    });

    machines = [
      {
        name: 'genba_1',
        host: 'factory-vps',
        target: 'factory-vps',
        state: 'connected',
        hasGemba: true,
      },
      {
        name: 'genba_2',
        host: 'backup-vps',
        target: 'backup-vps',
        state: 'connected',
        hasGemba: true,
      },
    ];
    await controller.syncTargets(
      [
        { machine: null, cwd: '/local' },
        { machine: 'genba_1', cwd: null },
        { machine: 'genba_2', cwd: null },
      ],
      () => {},
    );
    expect(store.state.machines['genba_2']?.connection.state).toBe('live');

    machines = [
      {
        name: 'genba_1',
        host: 'factory-vps',
        target: 'factory-vps',
        state: 'unreachable',
        why: 'network dropped',
        hasGemba: true,
      },
      {
        name: 'genba_2',
        host: 'backup-vps',
        target: 'backup-vps',
        state: 'connected',
        hasGemba: true,
      },
    ];
    await controller.syncTargets(
      [
        { machine: null, cwd: '/local' },
        { machine: 'genba_1', cwd: null },
        { machine: 'genba_2', cwd: null },
      ],
      () => {},
    );
    expect(store.state.machines['genba_1']?.connection).toEqual({
      state: 'machine_offline',
      reason: 'network dropped',
    });
    expect(store.state.machines['local']?.connection.state).toBe('live');
    expect(store.state.machines['genba_2']?.connection.state).toBe('live');
  });
});
