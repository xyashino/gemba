import type { SseEventFrame } from '@repo/contracts/events.contract';
import type { SnapshotFull } from '@repo/contracts/factory.contract';
import type { CliFactoryClient } from '@repo/factory-client/cli-client';
import { ApiUnreachableError } from '@repo/factory-client/errors';
import { describe, expect, it, vi } from 'vitest';
import { createFleetClient } from '../application/fleet-client.ts';
import type { ForgeControlPort } from '../ports/forge-control.port.ts';
import type {
  WorkerTarget,
  WorkerTransportPort,
} from '../ports/worker-transport.port.ts';

const REPO_KEY = 'github.com/org/alpha';

const makeSnapshot = (
  seq: number,
  host: string,
  orders: SnapshotFull['orders'] = [],
): SnapshotFull => ({
  code: 200,
  unchanged: false,
  seq,
  health: {
    host,
    version: '1.0.0',
    projectsCount: 1,
    pid: 123,
    eventSeq: seq,
    desired: 1,
    crashLoop: false,
    cells: [],
  },
  projects: [
    {
      id: 'p1',
      name: 'alpha',
      adapter: 'git-forge',
      rootPath: '/repos/alpha',
      maxCells: 1,
      configJson: { remoteUrl: `https://${REPO_KEY}.git` },
      createdAt: '2027-01-01T00:00:00Z',
      updatedAt: '2027-01-01T00:00:00Z',
    },
  ],
  orders,
  incidents: [],
  stats: {
    filters: { projectId: null, line: null, since: null, sinceIso: null },
    totals: {
      orders: orders.length,
      ordersByStatus: {
        queued: 0,
        running: 0,
        blocked: 0,
        delivered: orders.filter((o) => o.status === 'delivered').length,
        merged: 0,
        closed: 0,
        cancelled: 0,
      },
      jobs: 0,
      passedJobs: 0,
      failedJobs: 0,
      envErrorJobs: 0,
      retries: 0,
      flakyChecks: 0,
      durationMs: 0,
      costUsd: 0,
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      missingCostJobs: 0,
      missingUsageJobs: 0,
    },
    byLine: [],
    byRunnerModel: [],
    topOrders: [],
  },
});

const makeForge = (
  overrides?: Partial<ForgeControlPort>,
): ForgeControlPort => ({
  listInbox: vi.fn(async () => []),
  listOpenPrs: vi.fn(async () => []),
  getChecks: vi.fn(async () => []),
  rebasePr: vi.fn(async () => ({ status: 'rebased' as const })),
  claimAndLabel: vi.fn(async () => ({
    status: 'acquired' as const,
    warnings: [],
  })),
  unlockClaim: vi.fn(async () => ({ warnings: [] })),
  ...overrides,
});

const emptyStream = (): AsyncIterable<SseEventFrame> => ({
  [Symbol.asyncIterator]: () => ({
    next: async () => ({ value: undefined, done: true }),
  }),
});

const unused = async (): Promise<never> => {
  throw new Error('unused mock method');
};

const makeMockClient = (
  overrides?: Partial<{
    snapshot: CliFactoryClient['snapshot'];
    importOrders: CliFactoryClient['orders']['import'];
    syncPrs: CliFactoryClient['orders']['syncPrs'];
    stream: CliFactoryClient['events']['stream'];
  }>,
): CliFactoryClient => ({
  health: vi.fn(async () => ({
    code: 200 as const,
    host: 'vps-alpha',
    version: '1.0.0',
    projectsCount: 1,
    pid: 123,
    eventSeq: 1,
    desired: 1,
    crashLoop: false,
    cells: [],
  })),
  snapshot:
    overrides?.snapshot ?? vi.fn(async () => makeSnapshot(1, 'vps-alpha')),
  stats: unused,
  shutdown: unused,
  projects: {
    list: unused,
    get: unused,
    create: unused,
    update: unused,
    delete: unused,
  },
  orders: {
    list: unused,
    get: unused,
    import:
      overrides?.importOrders ??
      vi.fn(async () => ({
        code: 200 as const,
        imported: 1,
        updated: 0,
        cancelled: 0,
        skipped: 0,
      })),
    cancel: unused,
    syncPrs:
      overrides?.syncPrs ??
      vi.fn(async () => ({ code: 200 as const, updated: [], skipped: [] })),
  },
  incidents: {
    list: unused,
    resolve: unused,
  },
  cells: {
    scale: vi.fn(async () => ({
      code: 200 as const,
      desired: 2,
      crashLoop: false,
      cells: [],
    })),
  },
  events: {
    stream: overrides?.stream ?? emptyStream,
  },
});

const makeTarget = (machineId: string): WorkerTarget => ({
  machineId,
  kind: 'vps',
  label: machineId,
  machine: machineId,
  cwd: null,
});

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

describe('fleet-client', () => {
  it('coalesces concurrent refreshWorker calls into single-flight plus one follow-up', async () => {
    let calls = 0;
    let holdFirst = false;
    let releaseFirst: (() => void) | null = null;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const client = makeMockClient({
      snapshot: vi.fn(async () => {
        calls += 1;
        if (holdFirst && calls === 1) await firstGate;
        return makeSnapshot(calls, 'vps-alpha');
      }),
    });
    const transport: WorkerTransportPort = {
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        client,
        eventSeq: 1,
      })),
      disconnect: vi.fn(async () => {}),
      clientFor: () => client,
    };
    const fleet = createFleetClient({
      transport,
      forge: makeForge(),
      refreshDebounceMs: 10,
    });
    await fleet.connectWorker(makeTarget('vps-1'));
    calls = 0;
    holdFirst = true;

    const p1 = fleet.refreshWorker('vps-1');
    const p2 = fleet.refreshWorker('vps-1');
    const p3 = fleet.refreshWorker('vps-1');
    await delay(10);
    expect(calls).toBe(1);
    releaseFirst!();
    await Promise.all([p1, p2, p3]);

    expect(calls).toBe(2);
    await fleet.dispose();
  });

  it('propagates stale delivered orders to worker syncPrs after forge refresh', async () => {
    const syncPrs = vi.fn(async () => ({
      code: 200 as const,
      updated: [{ slug: 'done-order', status: 'merged' as const }],
      skipped: [],
    }));
    const client = makeMockClient({
      snapshot: vi.fn(async () =>
        makeSnapshot(1, 'vps-alpha', [
          {
            id: 'done-order',
            projectId: 'p1',
            slug: 'done-order',
            title: 'Done order',
            body: '',
            line: 'build',
            type: 'feat',
            priority: 'medium',
            status: 'delivered',
            parentSlug: null,
            planId: null,
            externalRef: null,
            inputJson: null,
            artifactJson: null,
            issueNumber: 1,
            issueUrl: 'https://github.com/org/alpha/issues/1',
            prUrl: 'https://github.com/org/alpha/pull/42',
            prNumber: 42,
            prOutcome: 'open',
            resetWorkspace: false,
            createdAt: '2027-01-01T00:00:00Z',
            updatedAt: '2027-01-01T00:00:00Z',
            startedAt: null,
            deliveredAt: null,
            mergedAt: null,
            runOptions: null,
            waitingOn: null,
          },
        ]),
      ),
      syncPrs,
    });
    const transport: WorkerTransportPort = {
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        client,
        eventSeq: 1,
      })),
      disconnect: vi.fn(async () => {}),
      clientFor: () => client,
    };
    const fleet = createFleetClient({
      transport,
      forge: makeForge({ listOpenPrs: vi.fn(async () => []) }),
      resolveClosedPrOutcome: async () => 'merged',
    });

    await fleet.connectWorker(makeTarget('vps-1'));
    await fleet.refreshForge(REPO_KEY);

    expect(syncPrs).toHaveBeenCalledWith({
      projectId: 'p1',
      updates: [{ slug: 'done-order', outcome: 'merged' }],
    });
    expect(fleet.getState().board.columns.delivered).toHaveLength(0);
    await fleet.dispose();
  });

  it('rolls back forge claim lock when worker import fails during promoteIssue', async () => {
    const unlockClaim = vi.fn(async () => ({ warnings: [] }));
    const client = makeMockClient({
      importOrders: vi.fn(async () => {
        throw new Error('worker rejected import');
      }),
    });
    const transport: WorkerTransportPort = {
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        client,
        eventSeq: 1,
      })),
      disconnect: vi.fn(async () => {}),
      clientFor: () => client,
    };
    const fleet = createFleetClient({
      transport,
      forge: makeForge({ unlockClaim }),
    });
    await fleet.connectWorker(makeTarget('vps-1'));

    const result = await fleet.promoteIssue(
      {
        repoKey: REPO_KEY,
        issueNumber: 5,
        host: 'vps-alpha',
        lockRef: 'refs/locks/issue-5',
        importBody: {
          projectId: 'p1',
          orders: [
            {
              slug: 'new-order',
              title: 'New order',
              body: '',
              line: 'build',
              type: 'feat',
              priority: 'medium',
              parentSlug: null,
              planId: null,
              issueNumber: 5,
              issueUrl: 'https://github.com/org/alpha/issues/5',
            },
          ],
        },
      },
      'vps-1',
    );

    expect(result).toEqual({
      status: 'import_failed',
      lockRef: 'refs/locks/issue-5',
      error: 'worker rejected import',
      unlocked: true,
      rollbackError: null,
    });
    expect(unlockClaim).toHaveBeenCalledWith({
      repoKey: REPO_KEY,
      issueNumber: 5,
      lockRef: 'refs/locks/issue-5',
    });
    await fleet.dispose();
  });

  it('surfaces rollback failure and lockRef when unlockClaim also fails', async () => {
    const client = makeMockClient({
      importOrders: vi.fn(async () => {
        throw new Error('import boom');
      }),
    });
    const transport: WorkerTransportPort = {
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        client,
        eventSeq: 1,
      })),
      disconnect: vi.fn(async () => {}),
      clientFor: () => client,
    };
    const fleet = createFleetClient({
      transport,
      forge: makeForge({
        unlockClaim: vi.fn(async () => {
          throw new Error('unlock boom');
        }),
      }),
    });
    await fleet.connectWorker(makeTarget('vps-1'));

    const result = await fleet.promoteIssue(
      {
        repoKey: REPO_KEY,
        issueNumber: 8,
        host: 'vps-alpha',
        lockRef: 'refs/locks/issue-8',
        importBody: {
          projectId: 'p1',
          orders: [],
        },
      },
      'vps-1',
    );

    expect(result).toEqual({
      status: 'import_failed',
      lockRef: 'refs/locks/issue-8',
      error: 'import boom',
      unlocked: false,
      rollbackError: 'unlock boom',
    });
    await fleet.dispose();
  });

  it('preserves last known openPrs on transient forge failure and isolates offline workers', async () => {
    let failPrs = false;
    const forge = makeForge({
      listOpenPrs: vi.fn(async () => {
        if (failPrs) throw new Error('github 503');
        return [
          {
            repoKey: REPO_KEY,
            number: 11,
            url: 'https://github.com/org/alpha/pull/11',
            title: 'Keep me',
            state: 'open' as const,
            isDraft: false,
            mergeable: 'mergeable' as const,
            headBranch: 'feat/keep',
            baseBranch: 'main',
            updatedAt: '2027-01-01T00:00:00Z',
            orderSlug: 'keep-me',
            orderStatus: 'delivered',
          },
        ];
      }),
    });
    const okClient = makeMockClient();
    const transport: WorkerTransportPort = {
      connect: vi.fn(async (target) => {
        if (target.machineId === 'vps-down') {
          return { status: 'error' as const, message: 'connection refused' };
        }
        return { status: 'connected' as const, client: okClient, eventSeq: 1 };
      }),
      disconnect: vi.fn(async () => {}),
      clientFor: (id) => (id === 'vps-ok' ? okClient : null),
    };
    const fleet = createFleetClient({ transport, forge });

    await fleet.syncWorkers([makeTarget('vps-ok'), makeTarget('vps-down')]);
    await fleet.refreshForge(REPO_KEY);
    expect(fleet.getState().board.columns.delivered).toHaveLength(1);

    failPrs = true;
    await fleet.refreshForge(REPO_KEY);

    expect(fleet.getState().workers['vps-ok']?.connection.state).toBe('live');
    expect(fleet.getState().workers['vps-down']?.connection.state).toBe(
      'offline',
    );
    expect(fleet.getState().board.columns.delivered).toHaveLength(1);
    expect(fleet.getState().forgeByRepo[REPO_KEY]?.error).toContain(
      'github 503',
    );
    await fleet.dispose();
  });

  it('reconnects after a recoverable SSE stream drop and cleans up on dispose', async () => {
    let streamCalls = 0;
    const frames: SseEventFrame[] = [
      {
        seq: 2,
        data: {
          type: 'order',
          at: '2027-01-01T00:00:02Z',
          order: 'order-1',
        },
      },
    ];
    const client = makeMockClient({
      stream: async function* () {
        streamCalls += 1;
        if (streamCalls === 1) {
          throw new ApiUnreachableError('network blip');
        }
        for (const frame of frames) yield frame;
      },
    });
    const disconnect = vi.fn(async () => {});
    const transport: WorkerTransportPort = {
      connect: vi.fn(async () => ({
        status: 'connected' as const,
        client,
        eventSeq: 1,
      })),
      disconnect,
      clientFor: () => client,
    };
    const fleet = createFleetClient({
      transport,
      forge: makeForge(),
      reconnectBaseMs: 5,
      reconnectMaxMs: 20,
      refreshDebounceMs: 10,
    });

    await fleet.connectWorker(makeTarget('vps-1'));
    await delay(80);

    expect(streamCalls).toBeGreaterThanOrEqual(2);
    expect(fleet.getState().workers['vps-1']?.connection.state).toBe('live');
    await fleet.dispose();
    expect(disconnect).toHaveBeenCalledWith('vps-1');
  });
});
