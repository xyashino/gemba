import { describe, expect, it, vi } from 'vitest';
import type { ExecResult } from 'herdr';
import { RECONNECT_BACKOFF_MS } from '../configuration/constraints.ts';
import { createConnectionController } from '../core/connection-controller.ts';
import { createDashboardStore } from '../core/store.ts';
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
});
