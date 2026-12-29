import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StatsBody } from '@repo/contracts/factory.contract';
import { runSnapshot } from '../cli/commands/snapshot.ts';
import type { CliDeps } from '../cli/context.ts';
import { CliError } from '../cli/context.ts';
import { EXIT } from '../domain/exit-codes.ts';

const state = vi.hoisted(() => ({
  paths: [] as string[],
  eventSeq: 7,
  failRepoRoot: false,
}));

vi.mock('../cli/daemon-link.ts', () => ({
  requireDaemon: async () => ({
    api: {
      request: async (_method: string, path: string) => {
        state.paths.push(path);
        if (path.startsWith('/orders?')) {
          return {
            code: 200,
            items: [
              {
                id: 'ord-1',
                slug: 'add-snapshot',
                title: 'Add snapshot',
                body: 'snapshot body',
                line: 'fast',
                type: 'feat',
                priority: 'high',
                status: 'queued',
                parentSlug: null,
                planId: null,
                prUrl: null,
                prNumber: null,
                prOutcome: null,
                createdAt: '2026-12-28T10:00:00.000Z',
                updatedAt: '2026-12-28T10:00:00.000Z',
                startedAt: null,
                deliveredAt: null,
                mergedAt: null,
                waitingOn: null,
              },
            ],
            nextCursor: null,
          };
        }
        if (path.startsWith('/incidents?')) {
          return { code: 200, items: [], nextCursor: null };
        }
        if (path.startsWith('/stats')) {
          const body: StatsBody = {
            filters: { line: null, since: null, sinceIso: null },
            totals: {
              orders: 1,
              ordersByStatus: {
                queued: 1,
                running: 0,
                blocked: 0,
                delivered: 0,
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
              avgDurationMs: null,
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
            byMachine: [],
            byRunnerModel: [],
            topOrders: [],
          };
          return { code: 200, ...body };
        }
        throw new Error(`unexpected path ${path}`);
      },
      events: async function* () {
        yield* [];
      },
      eventStream: async function* () {
        yield* [];
      },
    },
    health: {
      code: 200,
      repoRoot: '/tmp/repo',
      pid: 42,
      eventSeq: state.eventSeq,
      desired: 1,
      crashLoop: false,
      cells: [],
    },
  }),
}));

const makeDeps = (out: string[] = []): CliDeps => ({
  cwd: '/tmp/repo',
  port: 7072,
  selfCommand: [],
  version: '0.2.0',
  buildCommit: '1234567abcdef',
  sourceDir: null,
  binaryPath: 'genba',
  git: {} as CliDeps['git'],
  process: {
    ...({} as CliDeps['process']),
    run: async () =>
      state.failRepoRoot
        ? { exitCode: 128, stdout: '', stderr: 'not a repo' }
        : { exitCode: 0, stdout: '/tmp/repo/.git\n', stderr: '' },
  },
  catalog: {} as CliDeps['catalog'],
  forgeOf: () => {
    throw new Error('forge must not be called by snapshot');
  },
  out: (text) => out.push(text),
  err: () => undefined,
});

afterEach(() => {
  state.paths = [];
  state.eventSeq = 7;
  state.failRepoRoot = false;
});

describe('genba snapshot', () => {
  it('returns full dashboard snapshot in one call without calling forge', async () => {
    const out: string[] = [];
    state.failRepoRoot = true;

    const code = await runSnapshot(makeDeps(out), {
      json: true,
      statsSince: '7d',
      activityLimit: '10',
    });

    expect(code).toBe(EXIT.ok);
    const parsed = JSON.parse(out.join('\n')) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      version: '0.2.0 (1234567)',
      seq: 7,
      health: {
        repoRoot: '/tmp/repo',
        pid: 42,
        desired: 1,
        crashLoop: false,
        cells: [],
      },
      queue: {
        desired: 1,
        cells: [],
      },
      inbox: null,
      incidents: [],
      activity: [],
    });
    expect(state.paths).toContain('/stats?since=7d');
    expect(state.paths.some((p) => p.startsWith('/orders?'))).toBe(true);
    expect(state.paths.some((p) => p.startsWith('/incidents?'))).toBe(true);
  });

  it('short-circuits when --since-seq matches current eventSeq', async () => {
    const out: string[] = [];
    state.eventSeq = 12;

    const code = await runSnapshot(makeDeps(out), {
      json: true,
      sinceSeq: '12',
    });

    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(out.join('\n'))).toEqual({ unchanged: true, seq: 12 });
    expect(state.paths).toEqual([]);
  });

  it.each([
    { sinceSeq: '-1', json: true },
    { sinceSeq: 'abc', json: true },
    { activityLimit: '0', json: true },
    { activityLimit: '501', json: true },
    { activityLimit: 'nope', json: true },
  ])('rejects invalid numeric options %j', async (options) => {
    await expect(runSnapshot(makeDeps(), options)).rejects.toThrow(CliError);
  });
});
