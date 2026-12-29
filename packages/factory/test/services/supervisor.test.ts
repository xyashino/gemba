import { describe, expect, it } from 'vitest';
import type { FsPort } from '@repo/os-kit/ports/fs.port';
import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import { createEdaEventBus } from '#adapters/eda/event-bus.adapter.ts';
import { createSqliteStore } from '#adapters/sqlite/store.ts';
import { createLineLoader } from '#application/core/lines.ts';
import type { CellHomes } from '#application/services/cells/cell-homes.ts';
import { createSupervisor } from '#application/services/cells/supervisor.ts';
import { STANDARD_LINE } from '../support/standard-line.ts';

const createHarness = () => {
  const store = createSqliteStore(':memory:');
  const events = createEdaEventBus(store);
  let seq = 0;
  let nowMs = 1_000;
  const alive = new Set<number>();
  let nextPid = 100;
  const files = new Map<string, string>();
  const openedHomes: string[] = [];
  const closedHomes: string[] = [];
  const knownHomes = new Set<string>();
  const terminated: number[] = [];

  const clock = {
    now: () => nowMs,
    iso: () => new Date(nowMs).toISOString(),
    sleep: async (ms: number) => {
      nowMs += ms;
    },
  };

  const fs: FsPort = {
    exists: async (path) => files.has(path),
    readText: async (path) => files.get(path) ?? '',
    writeText: async (path, content) => {
      files.set(path, content);
    },
    appendText: async (path, content) => {
      files.set(path, `${files.get(path) ?? ''}${content}`);
    },
    remove: async (path) => {
      files.delete(path);
    },
    removeDir: async () => undefined,
    list: async () => [],
    filesAt: async () => [],
    readStdin: async () => '',
  };

  const processes: ProcessPort = {
    spawnDetached: async () => {
      const pid = (nextPid += 1);
      alive.add(pid);
      return pid;
    },
    isAlive: (pid) => alive.has(pid),
    parentPid: () => 1,
    isGroupAlive: () => false,
    terminate: (pid) => {
      terminated.push(pid);
      alive.delete(pid);
    },
    forceKill: (pid) => {
      terminated.push(pid);
      alive.delete(pid);
    },
    signalGroup: () => undefined,
    commandOf: async () => null,
    run: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
    probeUrl: async () => false,
  };

  const homes: CellHomes = {
    open: async (cellId) => {
      openedHomes.push(cellId);
      knownHomes.add(cellId);
    },
    close: async (cellId) => {
      closedHomes.push(cellId);
      knownHomes.delete(cellId);
    },
    known: async () => [...knownHomes],
    note: async () => undefined,
  };

  const context = {
    store,
    clock,
    newId: (prefix: string) => `${prefix}-${(seq += 1)}`,
    publish: events.publish,
    lineOf: createLineLoader(() => STANDARD_LINE),
  };

  const supervisor = createSupervisor({
    context,
    process: processes,
    fs,
    repoRoot: '/repo',
    dataDir: '/repo/.genba-local',
    daemonUrl: 'http://127.0.0.1:7072',
    cellCommand: ['genba', '__cell'],
    newToken: () => `tok-${(seq += 1)}`,
    homes,
  });

  const startJobOn = async (cellId: string, slug: string) => {
    const now = clock.iso();
    const order = {
      id: context.newId('ord'),
      slug,
      title: slug,
      body: 'body',
      line: 'standard',
      type: null,
      priority: 'medium' as const,
      status: 'running' as const,
      parentSlug: null,
      planId: null,
      issueNumber: null,
      targetMachineId: null,
      issueUrl: null,
      prUrl: null,
      prNumber: null,
      prOutcome: null,
      createdAt: now,
      updatedAt: now,
      startedAt: now,
      deliveredAt: null,
      mergedAt: null,
      resetWorktree: false,
      runOptions: null,
    };
    const step = {
      id: context.newId('stp'),
      orderId: order.id,
      stationId: 'build',
      status: 'running' as const,
      attemptsUsed: 1,
      maxAttempts: 2,
      feedback: null,
      evidence: null,
      startedAt: now,
      finishedAt: null,
    };
    const job = {
      id: context.newId('job'),
      orderId: order.id,
      stepId: step.id,
      cellId,
      machineId: null,
      stationId: 'build',
      attempt: 1,
      status: 'running' as const,
      runner: null,
      model: null,
      tier: null,
      durationMs: null,
      tokensUsed: null,
      session: null,
      costUsd: null,
      usage: null,
      summary: null,
      startedAt: now,
      finishedAt: null,
    };
    await store.insertOrder(order, [step]);
    await store.insertJob(job);
    return { order, step, job };
  };

  const finishJob = async (jobId: string) => {
    await store.updateJob(jobId, {
      status: 'completed',
      finishedAt: clock.iso(),
    });
  };

  return {
    store,
    supervisor,
    openedHomes,
    closedHomes,
    terminated,
    startJobOn,
    finishJob,
  };
};

describe('supervisor scale and drain', () => {
  it('eagerly opens cell homes when scaling up', async () => {
    const { supervisor, openedHomes } = createHarness();

    await supervisor.scale(2);

    expect(openedHomes).toEqual(['cell_1', 'cell_2']);
    expect(await supervisor.status()).toMatchObject({
      desired: 2,
      crashLoop: false,
      cells: [
        { cellId: 'cell_1', state: 'idle', jobId: null },
        { cellId: 'cell_2', state: 'idle', jobId: null },
      ],
    });
  });

  it('stops excess idle cells immediately and marks excess running cells draining', async () => {
    const { supervisor, closedHomes, startJobOn, finishJob } = createHarness();
    await supervisor.scale(2);
    const { job } = await startJobOn('cell_1', 'order-a');

    await supervisor.scale(0);

    expect(closedHomes).toEqual(['cell_2']);
    expect(supervisor.isStopping('cell_1')).toBe(true);
    expect((await supervisor.status()).cells).toEqual([
      expect.objectContaining({
        cellId: 'cell_1',
        state: 'draining',
        jobId: job.id,
      }),
    ]);

    await finishJob(job.id);
    await supervisor.reconcile();

    expect((await supervisor.status()).cells).toEqual([]);
    expect(closedHomes).toEqual(['cell_2', 'cell_1']);
  });

  it('stops idle slots before draining running slots on mixed scale-down', async () => {
    const { supervisor, closedHomes, startJobOn } = createHarness();
    await supervisor.scale(2);
    await startJobOn('cell_2', 'order-b');

    await supervisor.scale(1);

    expect(closedHomes).toEqual(['cell_1']);
    expect(supervisor.isStopping('cell_2')).toBe(false);
    expect((await supervisor.status()).cells).toEqual([
      expect.objectContaining({
        cellId: 'cell_2',
        state: 'running',
      }),
    ]);
  });

  it('cancels draining without respawning when scaling back up', async () => {
    const { supervisor, openedHomes, startJobOn } = createHarness();
    await supervisor.scale(2);
    await startJobOn('cell_1', 'order-a');
    await startJobOn('cell_2', 'order-b');

    await supervisor.scale(1);
    expect(supervisor.isStopping('cell_1')).toBe(false);
    expect(supervisor.isStopping('cell_2')).toBe(true);

    await supervisor.scale(2);
    expect(supervisor.isStopping('cell_2')).toBe(false);
    expect(openedHomes).toEqual(['cell_1', 'cell_2']);
    expect((await supervisor.status()).cells.map((c) => c.state)).toEqual([
      'running',
      'running',
    ]);
  });

  it('force-stops running cells and refunds their jobs on scale --force and stopAll', async () => {
    const { store, supervisor, closedHomes, startJobOn } = createHarness();
    await supervisor.scale(2);
    const first = await startJobOn('cell_1', 'order-a');
    const second = await startJobOn('cell_2', 'order-b');

    await supervisor.scale(1, { force: true });

    expect(closedHomes).toEqual(['cell_2']);
    expect((await store.stepsOf(second.order.id))[0]).toMatchObject({
      status: 'pending',
      attemptsUsed: 0,
    });
    expect((await store.findJob(first.job.id))?.status).toBe('running');

    await supervisor.stopAll();

    expect(closedHomes).toEqual(['cell_2', 'cell_1']);
    expect((await store.stepsOf(first.order.id))[0]).toMatchObject({
      status: 'pending',
      attemptsUsed: 0,
    });
    expect((await supervisor.status()).cells).toEqual([]);
  });
});
