import { describe, expect, it } from 'vitest';
import type { FsPort } from '@repo/os-kit/ports/fs.port';
import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import { createEdaEventBus } from '#adapters/eda/event-bus.adapter.ts';
import { createSqliteStore } from '#adapters/sqlite/store.ts';
import { createLineLoader } from '#application/core/lines.ts';
import { DEFAULT_FACTORY_VERSION } from '#config.ts';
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
  const spawnEnvs: Array<Record<string, string | undefined>> = [];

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
    spawnDetached: async (spec) => {
      spawnEnvs.push(spec.env ?? {});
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
    version: DEFAULT_FACTORY_VERSION,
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

  const startJobOn = (cellId: string, slug: string, projectId = 'default') => {
    const now = clock.iso();
    const order = {
      id: context.newId('ord'),
      slug,
      projectId,
      title: slug,
      body: 'body',
      line: 'standard',
      type: null,
      priority: 'medium' as const,
      status: 'running' as const,
      parentSlug: null,
      planId: null,
      issueNumber: null,
      issueUrl: null,
      prUrl: null,
      prNumber: null,
      externalRef: null,
      inputJson: null,
      artifactJson: null,
      resetWorkspace: false,
      prOutcome: null,
      createdAt: now,
      updatedAt: now,
      startedAt: now,
      deliveredAt: null,
      mergedAt: null,
      runOptions: null,
    };
    const step = {
      id: context.newId('stp'),
      projectId,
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
      projectId,
      orderId: order.id,
      stepId: step.id,
      cellId,
      stationId: 'build',
      attempt: 1,
      status: 'running' as const,
      runner: null,
      model: null,
      tier: null,
      durationMs: null,
      session: null,
      costUsd: null,
      usage: null,
      summary: null,
      startedAt: now,
      finishedAt: null,
    };
    store.insertOrder(order, [step]);
    store.insertJob(job);
    return { order, step, job };
  };

  const finishJob = (jobId: string) => {
    store.updateJob(jobId, {
      status: 'completed',
      finishedAt: clock.iso(),
    });
  };

  return {
    store,
    supervisor,
    openedHomes,
    closedHomes,
    knownHomes,
    terminated,
    spawnEnvs,
    startJobOn,
    finishJob,
  };
};

describe('supervisor scale and drain', () => {
  it('eagerly opens cell homes with unique random ids when scaling up', async () => {
    const { supervisor, openedHomes } = createHarness();

    await supervisor.scale(2);

    expect(openedHomes).toHaveLength(2);
    const [firstId, secondId] = openedHomes;
    expect(firstId).toMatch(/^cell_[0-9a-f]{8}$/);
    expect(secondId).toMatch(/^cell_[0-9a-f]{8}$/);
    expect(firstId).not.toBe(secondId);
    expect(supervisor.status()).toMatchObject({
      desired: 2,
      crashLoop: false,
      cells: [
        { cellId: firstId, state: 'idle', jobId: null },
        { cellId: secondId, state: 'idle', jobId: null },
      ],
    });
  });

  it('stops excess idle cells immediately and marks excess running cells draining', async () => {
    const { supervisor, openedHomes, closedHomes, startJobOn, finishJob } =
      createHarness();
    await supervisor.scale(2);
    const [firstId, secondId] = openedHomes;
    const { job } = startJobOn(firstId!, 'order-a');

    await supervisor.scale(0);

    expect(closedHomes).toEqual([secondId]);
    expect(supervisor.isStopping(firstId!)).toBe(true);
    expect(supervisor.status().cells).toEqual([
      expect.objectContaining({
        cellId: firstId,
        state: 'draining',
        jobId: job.id,
      }),
    ]);

    finishJob(job.id);
    await supervisor.reconcile();

    expect(supervisor.status().cells).toEqual([]);
    expect(closedHomes).toEqual([secondId, firstId]);
  });

  it('stops idle cells before draining running cells on mixed scale-down', async () => {
    const { supervisor, openedHomes, closedHomes, startJobOn } =
      createHarness();
    await supervisor.scale(2);
    const [firstId, secondId] = openedHomes;
    startJobOn(secondId!, 'order-b');

    await supervisor.scale(1);

    expect(closedHomes).toEqual([firstId]);
    expect(supervisor.isStopping(secondId!)).toBe(false);
    expect(supervisor.status().cells).toEqual([
      expect.objectContaining({
        cellId: secondId,
        state: 'running',
      }),
    ]);
  });

  it('cancels draining without respawning when scaling back up', async () => {
    const { supervisor, openedHomes, startJobOn } = createHarness();
    await supervisor.scale(2);
    const [firstId, secondId] = openedHomes;
    startJobOn(firstId!, 'order-a');
    startJobOn(secondId!, 'order-b');

    await supervisor.scale(1);
    expect(supervisor.isStopping(firstId!)).toBe(false);
    expect(supervisor.isStopping(secondId!)).toBe(true);

    await supervisor.scale(2);
    expect(supervisor.isStopping(secondId!)).toBe(false);
    expect(openedHomes).toEqual([firstId, secondId]);
    expect(supervisor.status().cells.map((c) => c.state)).toEqual([
      'running',
      'running',
    ]);
  });

  it('force-stops newest running cells first and refunds their jobs on scale --force and stopAll', async () => {
    const { store, supervisor, openedHomes, closedHomes, startJobOn } =
      createHarness();
    await supervisor.scale(2);
    const [firstId, secondId] = openedHomes;
    const first = startJobOn(firstId!, 'order-a');
    const second = startJobOn(secondId!, 'order-b');

    await supervisor.scale(1, { force: true });

    expect(closedHomes).toEqual([secondId]);
    expect(store.stepsOf(second.order.id)[0]).toMatchObject({
      status: 'pending',
      attemptsUsed: 0,
    });
    expect(store.findJob(first.job.id)?.status).toBe('running');

    await supervisor.stopAll();

    expect(closedHomes).toEqual([secondId, firstId]);
    expect(store.stepsOf(first.order.id)[0]).toMatchObject({
      status: 'pending',
      attemptsUsed: 0,
    });
    expect(supervisor.status().cells).toEqual([]);
  });

  it('assigns a fresh id when respawning after stop and purges orphaned homes', async () => {
    const { supervisor, openedHomes, closedHomes, knownHomes } =
      createHarness();
    knownHomes.add('cell_deadbeef');

    await supervisor.scale(1);
    const [firstId] = openedHomes;
    expect(closedHomes).toEqual(['cell_deadbeef']);

    await supervisor.scale(0);
    await supervisor.scale(1);
    const [, replacementId] = openedHomes;
    expect(replacementId).toMatch(/^cell_[0-9a-f]{8}$/);
    expect(replacementId).not.toBe(firstId);
  });

  it('spawns stateless cells without GENBA_REPO_ROOT', async () => {
    const { supervisor, spawnEnvs } = createHarness();

    await supervisor.scale(1);

    expect(spawnEnvs).toHaveLength(1);
    expect(spawnEnvs[0]).not.toHaveProperty('GENBA_REPO_ROOT');
    expect(spawnEnvs[0]).toHaveProperty('GENBA_CELL_TOKEN');
    expect(spawnEnvs[0]).toHaveProperty('GENBA_DAEMON_URL');
  });

  it('requeues active jobs across multiple projects on recover without losing project ownership', async () => {
    const { store, supervisor, startJobOn } = createHarness();
    store.createProject({
      id: 'proj-b',
      name: 'proj-b',
      adapter: 'git-forge',
      rootPath: '/repo-b',
      maxCells: 1,
      configJson: null,
      createdAt: '2026-12-31T00:00:00.000Z',
      updatedAt: '2026-12-31T00:00:00.000Z',
    });
    const first = startJobOn('cell_aaaaaaaa', 'order-a', 'default');
    const second = startJobOn('cell_bbbbbbbb', 'order-b', 'proj-b');

    await supervisor.recover();

    expect(store.findOrder(first.order.id)?.projectId).toBe('default');
    expect(store.findOrder(second.order.id)?.projectId).toBe('proj-b');
    expect(store.stepsOf(first.order.id)[0]?.status).toBe('pending');
    expect(store.stepsOf(second.order.id)[0]?.status).toBe('pending');
  });
});
