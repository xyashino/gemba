import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import type { FsPort, LockPort } from '@repo/os-kit/ports/fs.port';
import { orderRunsDirOf } from '@repo/line/cells';
import { DELIVER_STATION, ESCALATE_STATION } from '@repo/line/stations';
import { runCellLoop } from '../runtime/loop.ts';
import { loadManifest } from '../runtime/context.ts';
import {
  runDeliverStation,
  runEscalation,
} from '../runtime/station-deliver.ts';
import { ensureWorktree, runWorktreeHook } from '../runtime/worktree.ts';
import type { GitPort } from '../ports/git.port.ts';
import type { CellFactoryClient } from '@repo/factory-client/cell-client';
import type { RunnerCatalogPort, RunnerPort } from '@repo/runners/runner.port';
import type { OperatorEndpointPort } from '../ports/operator.port.ts';
import type { ForgePort } from '../ports/forge.port.ts';

vi.mock('../builtin/registry.ts', () => ({ BUILTIN_ROLES: {} }));

vi.mock('../runtime/station-deliver.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/station-deliver.ts')>()),
  runDeliverStation: vi.fn(),
  runEscalation: vi.fn(),
}));

vi.mock('../runtime/worktree.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/worktree.ts')>()),
  ensureWorktree: vi.fn(),
  runWorktreeHook: vi.fn(),
}));

vi.mock('../runtime/context.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../runtime/context.ts')>()),
  loadManifest: vi.fn(),
  loadLine: vi.fn(),
}));

const REPO = '/repo';
const SLUG = 'add-login';
const ORDER_ID = 'order-1';
const JOB_ID = 'job-1';
const NOW = '2026-11-30T10:00:00.000Z';
const BASE_SHA = 'a1b2c3d';
const HEAD_SHA = 'e4f5a6b';
const PATCH = 'diff --git a/login.ts b/login.ts\n+export const login = 1;\n';

const jobOf = (stationId: string): JobAssignment['job'] => ({
  id: JOB_ID,
  projectId: 'default',
  orderId: ORDER_ID,
  stepId: `step-${stationId}`,
  cellId: 'once-1',
  stationId,
  attempt: 1,
  status: 'claimed',
  runner: null,
  model: null,
  tier: null,
  durationMs: null,
  session: null,
  costUsd: null,
  usage: null,
  startedAt: NOW,
  finishedAt: null,
});

const assignmentOf = (
  stationId: string,
  runOptions: JobAssignment['order']['runOptions'] = null,
): JobAssignment => ({
  project: {
    id: 'default',
    name: 'default',
    adapter: 'git-forge',
    rootPath: REPO,
    configJson: null,
  },
  job: jobOf(stationId),
  order: {
    id: ORDER_ID,
    projectId: 'default',
    slug: SLUG,
    title: 'Add login',
    body: 'Build the login form',
    line: 'standard',
    priority: 'medium',
    type: null,
    status: 'running',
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
    createdAt: NOW,
    updatedAt: NOW,
    startedAt: NOW,
    deliveredAt: null,
    mergedAt: null,
    runOptions,
  },
  steps: [],
  jobs: [],
  parentBranch: null,
  freshWorktree: false,
  feedback: null,
  incident: null,
});

const unusedPort = (): never => {
  throw new Error('not used by this test');
};

const fakeFs = (seed: Record<string, string>) => {
  const files = new Map(Object.entries(seed));
  const port: FsPort = {
    readText: async (path) => {
      const text = files.get(path);
      if (text === undefined) throw new Error(`no file ${path}`);
      return text;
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
    removeDir: unusedPort,
    exists: async (path) => files.has(path),
    list: unusedPort,
    filesAt: async (path) =>
      [...files.keys()]
        .filter((file) => file === path || file.startsWith(`${path}/`))
        .sort(),
    readStdin: unusedPort,
  };
  return { port, files };
};

const fakeGit = (): GitPort => {
  const git: Partial<GitPort> = {
    branchHead: async () => HEAD_SHA,
    baseRef: async (_cwd, base) => `origin/${base}`,
    mergeBaseOf: async () => BASE_SHA,
    patchBetween: async () => PATCH,
    statBetween: async () => ({ filesChanged: 1, insertions: 1, deletions: 0 }),
  };
  return git as GitPort;
};

const runOneJob = async (
  stationId: string,
  {
    fs,
    deliver,
    runOptions = null,
  }: {
    fs: FsPort;
    deliver?: boolean;
    runOptions?: JobAssignment['order']['runOptions'];
  },
): Promise<void> => {
  const stop = new AbortController();
  let claimed = false;
  const api: CellFactoryClient = {
    claim: async () => {
      if (claimed) {
        stop.abort();
        return { code: 200, assignment: null };
      }
      claimed = true;
      return { code: 200, assignment: assignmentOf(stationId, runOptions) };
    },
    trackRunner: async () => ({ code: 200 }),
    recordEvent: async () => ({ code: 200 }),
    completeJob: async () => ({
      code: 200,
      job: jobOf(stationId),
    }),
  };
  await runCellLoop({
    cellId: 'once-1',
    repoRoot: REPO,
    selfCommand: [],
    git: fakeGit(),
    fs,
    deliver,
    runner: {} as RunnerPort,
    catalog: {} as RunnerCatalogPort,
    operator: {} as OperatorEndpointPort,
    rootLock: {} as LockPort,
    forgeOf: (): ForgePort => unusedPort(),
    trackRunner: async () => undefined,
    signal: stop.signal,
    api,
    clock: { now: () => Date.parse(NOW), sleep: async () => undefined },
    log: () => undefined,
  });
};

const runsDir = join(REPO, orderRunsDirOf(ORDER_ID));

beforeEach(() => {
  vi.mocked(loadManifest).mockResolvedValue({
    git: { baseBranch: 'main' },
  } as Awaited<ReturnType<typeof loadManifest>>);
  vi.mocked(ensureWorktree).mockResolvedValue({
    path: join(REPO, '.worktrees', SLUG),
    branch: `genba/${SLUG}`,
    baseBranch: 'main',
    baseSha: BASE_SHA,
  });
  vi.mocked(runWorktreeHook).mockResolvedValue(null);
});

describe('cell loop local run', () => {
  it('writes diff.patch and metrics.json when a local delivery passes', async () => {
    const { port: fs, files } = fakeFs({});
    vi.mocked(runDeliverStation).mockResolvedValue({
      outcome: { kind: 'passed' },
    });

    await runOneJob(DELIVER_STATION, { fs, deliver: false });

    expect(files.get(join(runsDir, 'diff.patch'))).toBe(PATCH);
    expect(
      JSON.parse(files.get(join(runsDir, 'metrics.json')) ?? '{}'),
    ).toMatchObject({
      slug: SLUG,
      orderTitle: 'Add login',
      line: 'standard',
      baseSha: BASE_SHA,
      headSha: HEAD_SHA,
      branch: `genba/${SLUG}`,
      status: 'delivered',
      diff: { filesChanged: 1, insertions: 1, deletions: 0 },
    });
  });

  it('writes the local run as blocked when a local escalation hands off', async () => {
    const { port: fs, files } = fakeFs({});
    vi.mocked(runEscalation).mockResolvedValue({
      outcome: {
        kind: 'escalated',
        issueUrl: null,
        draftPrUrl: null,
        warning: null,
      },
    });

    await runOneJob(ESCALATE_STATION, { fs, deliver: false });

    expect(files.get(join(runsDir, 'diff.patch'))).toBe(PATCH);
    expect(
      JSON.parse(files.get(join(runsDir, 'metrics.json')) ?? '{}'),
    ).toMatchObject({ status: 'blocked' });
  });

  it('writes no local run files when delivery is the default', async () => {
    const { port: fs, files } = fakeFs({});
    vi.mocked(runDeliverStation).mockResolvedValue({
      outcome: { kind: 'passed', prUrl: 'https://example.invalid/pr/1' },
    });

    await runOneJob(DELIVER_STATION, { fs });

    expect(files.has(join(runsDir, 'diff.patch'))).toBe(false);
    expect(files.has(join(runsDir, 'metrics.json'))).toBe(false);
  });

  it('honors assignment.order.runOptions when deps fields are omitted', async () => {
    const { port: fs, files } = fakeFs({});
    vi.mocked(runDeliverStation).mockResolvedValue({
      outcome: { kind: 'passed' },
    });

    await runOneJob(DELIVER_STATION, {
      fs,
      runOptions: { deliver: false },
    });

    expect(files.get(join(runsDir, 'diff.patch'))).toBe(PATCH);
    expect(
      JSON.parse(files.get(join(runsDir, 'metrics.json')) ?? '{}'),
    ).toMatchObject({ status: 'delivered' });
  });
});
