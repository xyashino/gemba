import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { createSqliteStore } from '#adapters/sqlite/store.ts';
import { pushLocalStoreToTurso } from '#adapters/turso/push.ts';
import { createTursoStore } from '#adapters/turso/store.ts';
import type {
  StoredJob,
  StoredOrder,
  StoredStep,
  StorePort,
} from '#application/ports/store.port.ts';
import type { JobFinishedTelemetryEvent } from '#application/ports/telemetry.port.ts';
import { settleJob } from '#application/services/orders/settle-job.ts';
import { createFactoryCore } from '#bootstrap/transport.ts';
import { createLineLoader } from '#application/core/lines.ts';
import { createSystemClock } from '@repo/os-kit/process/system-clock';
import { STANDARD_LINE } from '../support/standard-line.ts';
import { tempDir } from '../support/temp-dir.ts';
import { CELL_TOKEN, CLI_TOKEN, createTestApp } from '../support/test-app.ts';

const AT = '2026-12-29T10:00:00.000Z';

const makeOrder = (
  id: string,
  slug: string,
  targetMachineId: string | null = null,
): StoredOrder => ({
  id,
  slug,
  title: `Order ${slug}`,
  body: 'body',
  line: 'standard',
  type: 'feat',
  priority: 'medium',
  status: 'queued',
  parentSlug: null,
  planId: null,
  targetMachineId,
  issueNumber: null,
  issueUrl: null,
  prUrl: null,
  prNumber: null,
  prOutcome: null,
  createdAt: AT,
  updatedAt: AT,
  startedAt: null,
  deliveredAt: null,
  mergedAt: null,
  resetWorktree: false,
  runOptions: null,
});

const makeStep = (id: string, orderId: string): StoredStep => ({
  id,
  orderId,
  stationId: 'build',
  status: 'pending',
  attemptsUsed: 0,
  maxAttempts: 2,
  feedback: null,
  evidence: null,
  startedAt: null,
  finishedAt: null,
});

const makeJob = (
  id: string,
  orderId: string,
  stepId: string,
  overrides: Partial<StoredJob> = {},
): StoredJob => ({
  id,
  orderId,
  stepId,
  cellId: 'cell_1',
  machineId: null,
  stationId: 'build',
  attempt: 1,
  status: 'running',
  runner: 'claude',
  model: 'sonnet',
  tier: 'strong',
  durationMs: null,
  tokensUsed: null,
  session: null,
  costUsd: 0.25,
  usage: null,
  summary: null,
  startedAt: AT,
  finishedAt: null,
  ...overrides,
});

const describeClaimParity = (
  name: string,
  openStore: () => Promise<StorePort>,
) => {
  describe(`claimNextJob (${name})`, () => {
    it('claims untargeted and matching orders while skipping other machines', async () => {
      const store = await openStore();
      await store.insertOrder(makeOrder('o-b', 'for-b', 'vps-b'), [
        makeStep('s-b', 'o-b'),
      ]);
      await store.insertOrder(makeOrder('o-any', 'for-any', null), [
        makeStep('s-any', 'o-any'),
      ]);
      await store.insertOrder(makeOrder('o-a', 'for-a', 'vps-a'), [
        makeStep('s-a', 'o-a'),
      ]);

      const first = await store.claimNextJob('vps-a');
      const second = await store.claimNextJob('vps-a');
      const third = await store.claimNextJob('vps-a');
      const forB = await store.claimNextJob('vps-b');

      expect(first?.slug).toBe('for-any');
      expect(second?.slug).toBe('for-a');
      expect(third).toBeUndefined();
      expect(forB?.slug).toBe('for-b');
      await store.close();
    });

    it('claims each queued order at most once under concurrent callers', async () => {
      const store = await openStore();
      await store.insertOrder(makeOrder('o-1', 'single', null), [
        makeStep('s-1', 'o-1'),
      ]);

      const results = await Promise.all([
        store.claimNextJob('vps-a'),
        store.claimNextJob('vps-b'),
        store.claimNextJob('vps-a'),
      ]);
      const claimed = results.filter((entry) => entry !== undefined);

      expect(claimed).toHaveLength(1);
      expect(claimed[0]?.slug).toBe('single');
      await store.close();
    });
  });
};

describeClaimParity('local sqlite', async () =>
  createSqliteStore(join(tempDir('factory-claim-sqlite'), 'genba.db')),
);

describeClaimParity('turso libsql file', async () =>
  createTursoStore({
    url: pathToFileURL(join(tempDir('factory-claim-turso'), 'turso.db')).href,
  }),
);

describe('createTursoStore transaction rollback', () => {
  it('rolls back earlier writes when work throws inside transaction', async () => {
    const store = await createTursoStore({
      url: pathToFileURL(join(tempDir('factory-turso-tx'), 'turso.db')).href,
    });

    await expect(
      store.transaction(async () => {
        await store.insertOrder(makeOrder('o-tx', 'rolled-back', null), [
          makeStep('s-tx', 'o-tx'),
        ]);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(await store.listOrders()).toEqual([]);
    expect(await store.listSteps()).toEqual([]);

    await store.transaction(async () => {
      await store.insertOrder(makeOrder('o-ok', 'committed', null), [
        makeStep('s-ok', 'o-ok'),
      ]);
    });

    expect((await store.findOrder('committed'))?.id).toBe('o-ok');
    expect(await store.listSteps()).toHaveLength(1);
    await store.close();
  });
});

describe('turso fallback in createFactoryCore', () => {
  it('warns and falls back to local sqlite when GENBA_DB_URL or GENBA_DB_TOKEN is missing', async () => {
    const dir = tempDir('factory-fallback');
    const warn = vi.fn();

    const core = await createFactoryCore({
      dbPath: join(dir, 'genba.db'),
      storeAdapter: 'turso',
      env: { GENBA_MACHINE_ID: 'vps-fallback' },
      warn,
      readRepo: () => STANDARD_LINE,
    });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('GENBA_DB_URL');
    expect(warn.mock.calls[0]?.[0]).toContain('GENBA_DB_TOKEN');
    expect(core.context.machineId).toBe('vps-fallback');

    await core.store.insertOrder(makeOrder('o-1', 'fallback-order', null), [
      makeStep('s-1', 'o-1'),
    ]);
    expect((await core.store.findOrder('fallback-order'))?.id).toBe('o-1');
    await core.store.close();
  });
});

describe('pushLocalStoreToTurso idempotency', () => {
  it('deduplicates orders by slug and namespaces jobs by (machine_id, local_job_id)', async () => {
    const dir = tempDir('factory-push');
    const vpsAPath = join(dir, 'vps-a.db');
    const vpsBPath = join(dir, 'vps-b.db');
    const tursoUrl = pathToFileURL(join(dir, 'shared.db')).href;

    const storeA = createSqliteStore(vpsAPath);
    await storeA.insertOrder(makeOrder('ord-a1', 'shared-slug', null), [
      makeStep('step-a1', 'ord-a1'),
    ]);
    await storeA.insertJob(
      makeJob('job-1', 'ord-a1', 'step-a1', {
        status: 'completed',
        durationMs: 1200,
        tokensUsed: 300,
        finishedAt: AT,
      }),
    );
    await storeA.close();

    const storeB = createSqliteStore(vpsBPath);
    await storeB.insertOrder(makeOrder('ord-b1', 'shared-slug', null), [
      makeStep('step-b1', 'ord-b1'),
    ]);
    await storeB.insertJob(
      makeJob('job-1', 'ord-b1', 'step-b1', {
        status: 'failed',
        durationMs: 2400,
        tokensUsed: 500,
        finishedAt: AT,
      }),
    );
    await storeB.close();

    const firstA = await pushLocalStoreToTurso({
      sqlitePath: vpsAPath,
      url: tursoUrl,
      machineId: 'vps-a',
    });
    const secondA = await pushLocalStoreToTurso({
      sqlitePath: vpsAPath,
      url: tursoUrl,
      machineId: 'vps-a',
    });
    const firstB = await pushLocalStoreToTurso({
      sqlitePath: vpsBPath,
      url: tursoUrl,
      machineId: 'vps-b',
    });

    expect(firstA).toEqual({
      machineId: 'vps-a',
      ordersPushed: 1,
      ordersSkipped: 0,
      jobsPushed: 1,
      jobsSkipped: 0,
    });
    expect(secondA).toEqual({
      machineId: 'vps-a',
      ordersPushed: 0,
      ordersSkipped: 1,
      jobsPushed: 0,
      jobsSkipped: 1,
    });
    expect(firstB).toEqual({
      machineId: 'vps-b',
      ordersPushed: 0,
      ordersSkipped: 1,
      jobsPushed: 1,
      jobsSkipped: 0,
    });

    const remote = await createTursoStore({ url: tursoUrl });
    const remoteOrders = await remote.listOrders();
    const remoteSteps = await remote.listSteps();
    const remoteJobs = await remote.listJobs();
    expect(remoteOrders).toHaveLength(1);
    expect(remoteSteps).toHaveLength(1);
    expect(remoteJobs).toHaveLength(2);
    expect(remoteJobs.map((job) => job.id).sort()).toEqual([
      'vps-a:job-1',
      'vps-b:job-1',
    ]);
    await remote.close();
  });
});

describe('TelemetrySink', () => {
  it('invokes onJobFinished on completion and failure with durationMs and tokensUsed', async () => {
    const events: JobFinishedTelemetryEvent[] = [];
    const store = createSqliteStore(':memory:');
    let ids = 0;
    const context = {
      store,
      clock: createSystemClock(),
      newId: (prefix: string) => `${prefix}-${(ids += 1)}`,
      publish: () => undefined,
      lineOf: createLineLoader(() => STANDARD_LINE),
      machineId: 'vps-telemetry',
      telemetry: {
        onJobFinished: (event: JobFinishedTelemetryEvent) => {
          events.push(event);
        },
      },
    };

    await store.insertOrder(makeOrder('o-1', 'telemetry-order', null), [
      makeStep('s-1', 'o-1'),
    ]);
    const passedJob = makeJob('j-pass', 'o-1', 's-1', {
      machineId: 'vps-telemetry',
    });
    await store.insertJob(passedJob);
    await settleJob(context, passedJob, {
      durationMs: 1500,
      usage: {
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 20,
        cacheWriteTokens: 5,
      },
      outcome: { kind: 'passed', summary: 'ok' },
    });

    const failedJob = makeJob('j-fail', 'o-1', 's-1', {
      attempt: 2,
      machineId: 'vps-telemetry',
    });
    await store.insertJob(failedJob);
    await settleJob(context, failedJob, {
      durationMs: 2500,
      usage: {
        inputTokens: 200,
        outputTokens: 100,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      outcome: { kind: 'failed', feedback: 'tests failed' },
    });

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      jobId: 'j-pass',
      machineId: 'vps-telemetry',
      status: 'completed',
      outcomeKind: 'passed',
      durationMs: 1500,
      tokensUsed: 175,
    });
    expect(events[1]).toMatchObject({
      jobId: 'j-fail',
      machineId: 'vps-telemetry',
      status: 'failed',
      outcomeKind: 'failed',
      durationMs: 2500,
      tokensUsed: 300,
    });
    await store.close();
  });
});

describe('GET /api/v1/stats', () => {
  it('returns overall counts, avgDurationMs, and byMachine breakdown', async () => {
    const { call } = createTestApp();
    const importRes = await call('POST', '/orders/import', {
      token: CLI_TOKEN,
      body: {
        orders: [
          {
            slug: 'stats-order',
            title: 'Stats order',
            body: 'body',
            line: 'standard',
            priority: 'medium',
          },
        ],
      },
    });
    expect(importRes.status).toBe(200);

    const claimRes = await call('POST', '/cells/claims', {
      token: CELL_TOKEN,
      body: { cellId: 'cell_1', quotas: [] },
    });
    const claimBody = (await claimRes.json()) as {
      assignment: { job: { id: string } };
    };
    const jobId = claimBody.assignment.job.id;

    const completeRes = await call('POST', `/jobs/${jobId}/complete`, {
      token: CELL_TOKEN,
      body: {
        cellId: 'cell_1',
        durationMs: 4000,
        runner: 'claude',
        model: 'sonnet',
        usage: {
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
        outcome: { kind: 'passed', summary: 'done' },
      },
    });
    expect(completeRes.status).toBe(200);

    const statsRes = await call('GET', '/stats', { token: CLI_TOKEN });
    expect(statsRes.status).toBe(200);
    const stats = (await statsRes.json()) as {
      totals: {
        jobs: number;
        durationMs: number;
        avgDurationMs: number | null;
      };
      byMachine: Array<{
        machineId: string | null;
        jobs: number;
        avgDurationMs: number | null;
        tokensUsed: number;
      }>;
    };

    expect(stats.totals.jobs).toBe(1);
    expect(stats.totals.durationMs).toBe(4000);
    expect(stats.totals.avgDurationMs).toBe(4000);
    expect(stats.byMachine).toEqual([
      expect.objectContaining({
        machineId: null,
        jobs: 1,
        avgDurationMs: 4000,
        tokensUsed: 150,
      }),
    ]);
  });

  it('groups stats across multiple machine IDs', async () => {
    const { call, store } = createTestApp();
    await store.insertOrder(makeOrder('o-m', 'multi-machine', null), [
      makeStep('s-m', 'o-m'),
    ]);
    await store.insertJob(
      makeJob('j-a1', 'o-m', 's-m', {
        machineId: 'vps-a',
        status: 'completed',
        durationMs: 1000,
        tokensUsed: 100,
        finishedAt: AT,
      }),
    );
    await store.insertJob(
      makeJob('j-a2', 'o-m', 's-m', {
        machineId: 'vps-a',
        status: 'completed',
        durationMs: 3000,
        tokensUsed: 200,
        finishedAt: AT,
      }),
    );
    await store.insertJob(
      makeJob('j-b1', 'o-m', 's-m', {
        machineId: 'vps-b',
        status: 'failed',
        durationMs: 5000,
        tokensUsed: 400,
        finishedAt: AT,
      }),
    );

    const statsRes = await call('GET', '/stats', { token: CLI_TOKEN });
    expect(statsRes.status).toBe(200);
    const stats = (await statsRes.json()) as {
      totals: {
        jobs: number;
        durationMs: number;
        avgDurationMs: number | null;
      };
      byMachine: Array<{
        machineId: string | null;
        jobs: number;
        passedJobs: number;
        failedJobs: number;
        avgDurationMs: number | null;
        tokensUsed: number;
      }>;
    };

    expect(stats.totals.jobs).toBe(3);
    expect(stats.totals.durationMs).toBe(9000);
    expect(stats.totals.avgDurationMs).toBe(3000);
    expect(stats.byMachine).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          machineId: 'vps-a',
          jobs: 2,
          passedJobs: 2,
          failedJobs: 0,
          avgDurationMs: 2000,
          tokensUsed: 300,
        }),
        expect.objectContaining({
          machineId: 'vps-b',
          jobs: 1,
          passedJobs: 0,
          failedJobs: 1,
          avgDurationMs: 5000,
          tokensUsed: 400,
        }),
      ]),
    );
  });
});
