import { describe, expect, it, vi } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import type { CellFactoryClient } from '@repo/factory-client/cell-client';
import type { FsPort, LockPort } from '@repo/os-kit/ports/fs.port';
import type { ClockPort } from '@repo/os-kit/ports/clock.port';
import type { RunnerCatalogPort, RunnerPort } from '@repo/runners/runner.port';
import { adapterFor } from '../adapters/registry.ts';
import type { ForgePort } from '../ports/forge.port.ts';
import type { GitPort } from '../ports/git.port.ts';
import type { OperatorEndpointPort } from '../ports/operator.port.ts';
import { runCellLoop } from '../runtime/loop.ts';

const DIR_MANIFEST = JSON.stringify({
  project: 'dir-demo',
  git: { provider: 'github', baseBranch: 'main' },
  defaults: { line: 'dir-line' },
  envAllowlist: [],
  memory: { dir: '.genba/memory', autoUpdate: false },
  orders: { label: 'genba:order', syncStatusLabels: false },
});

const DIR_LINE = `
name: dir-line
description: Local dir test line
stations:
  - id: check
    kind: inspection
    exec:
      - echo ok
deliver:
  to: branch
  report: .cell/build/report.md
`;

const assignmentFor = (
  stationId: string,
  adapter: 'git-forge' | 'dir' = 'dir',
): JobAssignment => ({
  job: {
    id: `job-${stationId}`,
    projectId: 'proj-dir',
    orderId: 'ord-1',
    stepId: `step-${stationId}`,
    cellId: 'cell-1',
    stationId,
    attempt: 1,
    status: 'running',
    runner: null,
    model: null,
    tier: null,
    durationMs: null,
    session: null,
    costUsd: null,
    usage: null,
    startedAt: '2026-12-31T00:00:00.000Z',
    finishedAt: null,
  },
  project: {
    id: 'proj-dir',
    name: 'dir-demo',
    adapter,
    rootPath: '/dir/project',
    configJson: null,
  },
  order: {
    id: 'ord-1',
    projectId: 'proj-dir',
    slug: 'process-data',
    title: 'Process data',
    body: 'Run dir line',
    line: 'dir-line',
    type: null,
    priority: 'medium',
    status: 'running',
    parentSlug: null,
    planId: null,
    externalRef: 'ext-42',
    inputJson: { key: 'value' },
    artifactJson: null,
    issueNumber: null,
    issueUrl: null,
    prUrl: null,
    prNumber: null,
    prOutcome: null,
    resetWorkspace: false,
    createdAt: '2026-12-31T00:00:00.000Z',
    updatedAt: '2026-12-31T00:00:00.000Z',
    startedAt: '2026-12-31T00:00:00.000Z',
    deliveredAt: null,
    mergedAt: null,
    runOptions: null,
  },
  steps: [],
  jobs: [],
  parentBranch: null,
  freshWorktree: false,
  feedback: null,
  incident:
    stationId === 'escalate'
      ? {
          id: 'inc-1',
          reason: 'env_error',
          stationId: 'check',
          summary: 'local boom',
          diagnosis: null,
        }
      : null,
});

const createMemoryFs = (initial: Record<string, string>): FsPort => {
  const files = new Map(Object.entries(initial));
  return {
    readText: async (path) => {
      const value = files.get(path);
      if (value === undefined) throw new Error(`missing ${path}`);
      return value;
    },
    writeText: async (path, text) => {
      files.set(path, text);
    },
    appendText: async (path, text) => {
      files.set(path, `${files.get(path) ?? ''}${text}`);
    },
    remove: async (path) => {
      files.delete(path);
    },
    removeDir: async () => undefined,
    exists: async (path) => files.has(path),
    list: async () => [],
    filesAt: async () => [],
    readStdin: async () => '',
  };
};

const createForbiddenGit = (): GitPort =>
  new Proxy({} as GitPort, {
    get: (_target, prop) =>
      vi.fn(async () => {
        throw new Error(`unexpected git call: ${String(prop)}`);
      }),
  });

const createForbiddenForge = (): ForgePort =>
  new Proxy({} as ForgePort, {
    get: (_target, prop) =>
      vi.fn(async () => {
        throw new Error(`unexpected forge call: ${String(prop)}`);
      }),
  });

const createNoopRunner = (): RunnerPort => ({
  start: async () => ({ id: 'run-1', pid: 100 }),
  wait: async () => ({ exitCode: 0 }),
  abort: async () => true,
});

const createNoopCatalog = (): RunnerCatalogPort => ({
  names: () => [],
  isInstalled: async () => false,
  runtimes: async () => [],
  models: async () => ({ supported: false, models: [] }),
  supportsMode: () => false,
  restrictsReadMode: () => false,
  commandLine: () => undefined,
  authEnv: () => [],
  parseOutput: () => undefined,
});

const createNoopOperator = (): OperatorEndpointPort => ({
  open: async () => ({ url: 'http://127.0.0.1:0', token: 't', env: {} }),
  close: async () => undefined,
});

const createNoopLock = (): LockPort => ({
  withLock: async (_dir, _signal, work) => work(),
});

const createClock = (): ClockPort => ({
  now: () => 1_700_000_000_000,
  sleep: async () => undefined,
});

describe('cell workspace and delivery adapters', () => {
  it('routes git-forge and dir adapters through exhaustive registry', () => {
    const gitForge = adapterFor('git-forge');
    const dir = adapterFor('dir');
    expect(gitForge.delivery.syncStatus).toBeDefined();
    expect(dir.delivery.syncStatus).toBeUndefined();
  });

  it('completes a dir-adapter inspection to deliver cycle with zero git or forge calls', async () => {
    const controller = new AbortController();
    const queue = [
      assignmentFor('check', 'dir'),
      assignmentFor('deliver', 'dir'),
    ];
    const completions: Parameters<CellFactoryClient['completeJob']>[1][] = [];
    const api: CellFactoryClient = {
      claim: async () => {
        const next = queue.shift() ?? null;
        if (next === null) controller.abort();
        return { code: 200, assignment: next };
      },
      completeJob: async (_jobId, body) => {
        completions.push(body);
        return {
          code: 200,
          job: assignmentFor('check', 'dir').job,
        };
      },
      trackRunner: async () => ({ code: 200, ok: true }),
      recordEvent: async () => ({ code: 200, ok: true }),
    };
    const forgeFactory = vi.fn(() => createForbiddenForge());

    await runCellLoop({
      cellId: 'cell-1',
      repoRoot: '/dir/project',
      selfCommand: ['gc'],
      git: createForbiddenGit(),
      fs: createMemoryFs({
        '/dir/project/.genba/config.json': DIR_MANIFEST,
        '/dir/project/.genba/lines/dir-line.yml': DIR_LINE,
      }),
      runner: createNoopRunner(),
      catalog: createNoopCatalog(),
      operator: createNoopOperator(),
      rootLock: createNoopLock(),
      forgeOf: forgeFactory,
      trackRunner: async () => undefined,
      signal: controller.signal,
      api,
      clock: createClock(),
      log: () => undefined,
    });

    expect(forgeFactory).not.toHaveBeenCalled();
    expect(completions).toHaveLength(2);
    expect(completions[0]?.outcome.kind).toBe('passed');
    expect(completions[1]?.outcome).toEqual({
      kind: 'passed',
      summary: 'delivered process-data',
      artifact: {
        kind: 'dir',
        path: '/dir/project',
        summary: 'delivered process-data',
      },
    });
  });

  it('escalates a dir-adapter order locally with zero git or forge calls', async () => {
    const controller = new AbortController();
    let sent = false;
    const completions: Parameters<CellFactoryClient['completeJob']>[1][] = [];
    const api: CellFactoryClient = {
      claim: async () => {
        if (sent) {
          controller.abort();
          return { code: 200, assignment: null };
        }
        sent = true;
        return { code: 200, assignment: assignmentFor('escalate', 'dir') };
      },
      completeJob: async (_jobId, body) => {
        completions.push(body);
        return {
          code: 200,
          job: assignmentFor('escalate', 'dir').job,
        };
      },
      trackRunner: async () => ({ code: 200, ok: true }),
      recordEvent: async () => ({ code: 200, ok: true }),
    };
    const forgeFactory = vi.fn(() => createForbiddenForge());

    await runCellLoop({
      cellId: 'cell-1',
      repoRoot: '/dir/project',
      selfCommand: ['gc'],
      git: createForbiddenGit(),
      fs: createMemoryFs({
        '/dir/project/.genba/config.json': DIR_MANIFEST,
        '/dir/project/.genba/lines/dir-line.yml': DIR_LINE,
      }),
      runner: createNoopRunner(),
      catalog: createNoopCatalog(),
      operator: createNoopOperator(),
      rootLock: createNoopLock(),
      forgeOf: forgeFactory,
      trackRunner: async () => undefined,
      signal: controller.signal,
      api,
      clock: createClock(),
      log: () => undefined,
    });

    expect(forgeFactory).not.toHaveBeenCalled();
    expect(completions).toHaveLength(1);
    expect(completions[0]?.outcome).toEqual({
      kind: 'escalated',
      issueUrl: null,
      draftPrUrl: null,
      warning: 'local boom',
    });
  });
});
