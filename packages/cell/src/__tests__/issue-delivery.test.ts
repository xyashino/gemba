import { parseLine } from '@repo/line/line';
import { parseRepoManifest } from '@repo/line/manifest';
import { describe, expect, it, vi } from 'vitest';
import type { FsPort } from '@repo/os-kit/ports/fs.port';
import type { ForgePort, PublishPrSpec } from '../ports/forge.port.ts';
import type { GitPort } from '../ports/git.port.ts';
import type { JobContext, Workspace } from '../runtime/context.ts';
import {
  runDeliverStation,
  runEscalation,
  syncIssueStatusLabels,
} from '../runtime/station-deliver.ts';

const FAKE_GITHUB_TOKEN = 'ghp_' + 'a'.repeat(36);

const MANIFEST = parseRepoManifest({
  project: 'demo',
  git: { provider: 'github', baseBranch: 'main', issues: true },
  orders: { label: 'genba:order', syncStatusLabels: true },
});

const LINE = parseLine(
  `
name: standard
description: Standard test line
operators:
  builder:
    profile: builder
    runner: claude
    model: sonnet
    timeout: 10m
    permission: write
stations:
  - id: build
    kind: operator
    operator: builder
deliver:
  to: new-pr
  report: build.report
  requireAdr: false
`,
  MANIFEST.operators,
);

const WORKSPACE: Workspace = {
  path: '/repo/.worktrees/42-demo',
  branch: 'feat/42-demo',
  baseBranch: 'main',
  baseSha: 'base123',
};

const makeForge = () => {
  const publishCalls: PublishPrSpec[] = [];
  const labelCalls: Array<{
    issueNumber: number;
    add?: Array<{ name: string }>;
    remove?: string[];
  }> = [];
  const commentCalls: Array<{ issueNumber: number; body: string }> = [];
  const andonCalls: unknown[] = [];
  const forge: ForgePort = {
    publishPr: vi.fn(async (spec: PublishPrSpec) => {
      publishCalls.push(spec);
      return {
        url: 'https://github.com/acme/app/pull/99',
        number: 99,
        warnings: [],
      };
    }),
    upsertAndonIssue: vi.fn(async (spec) => {
      andonCalls.push(spec);
      return {
        url: 'https://github.com/acme/app/issues/100',
        number: 100,
        warnings: [],
      };
    }),
    listIssues: vi.fn(async () => []),
    getIssue: vi.fn(async () => {
      throw new Error('unused');
    }),
    createIssue: vi.fn(async () => {
      throw new Error('unused');
    }),
    closeIssue: vi.fn(async () => undefined),
    commentIssue: vi.fn(async (_cwd, issueNumber, body) => {
      commentCalls.push({ issueNumber, body });
    }),
    setIssueLabels: vi.fn(async (spec) => {
      labelCalls.push(spec);
      return [];
    }),
    listPrs: vi.fn(async () => []),
    closePr: vi.fn(async () => undefined),
    setPrDraft: vi.fn(async () => undefined),
    getPrStatus: vi.fn(async () => 'open' as const),
    getPrInfo: vi.fn(async () => {
      throw new Error('unused');
    }),
    getPrDetails: vi.fn(async () => {
      throw new Error('unused');
    }),
    mergePr: vi.fn(async () => undefined),
    getPrChecks: vi.fn(async () => []),
    checkAuth: vi.fn(async () => true),
  };
  return { forge, publishCalls, labelCalls, commentCalls, andonCalls };
};

const makeJob = (
  forge: ForgePort,
  overrides: {
    issueNumber?: number | null;
    issueUrl?: string | null;
    planId?: string | null;
    syncStatusLabels?: boolean;
    diagnosis?: string | null;
    files?: Record<string, string>;
  } = {},
): { job: JobContext; git: GitPort; notes: string[] } => {
  const notes: string[] = [];
  const gitFields: Partial<GitPort> = {
    commitCountSince: vi.fn(async () => 1),
    addedPaths: vi.fn(async () => []),
    commitsSince: vi.fn(async () => []),
    removeTracked: vi.fn(async () => true),
    headSha: vi.fn(async () => 'head456'),
    push: vi.fn(async () => undefined),
    baseRef: vi.fn(async () => 'origin/main'),
    mergeBase: vi.fn(async () => 'base123'),
    isClean: vi.fn(async () => true),
    commitAll: vi.fn(async () => undefined),
    worktreeRemove: vi.fn(async () => undefined),
    deleteBranch: vi.fn(async () => undefined),
    worktreeAdd: vi.fn(async () => undefined),
    worktreeAttach: vi.fn(async () => undefined),
    excludeLocally: vi.fn(async () => undefined),
    branchHead: vi.fn(async () => 'head456'),
    acquireRemoteLock: vi.fn(async () => 'acquired' as const),
    releaseRemoteLock: vi.fn(async () => undefined),
    listRemoteLocks: vi.fn(async () => []),
  };
  const git = gitFields as GitPort;
  const files = overrides.files ?? {};
  const fsFields: Partial<FsPort> = {
    exists: vi.fn(async (path: string) => path in files),
    readText: vi.fn(async (path: string) => files[path] ?? ''),
    writeText: vi.fn(async () => undefined),
    appendText: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    list: vi.fn(async () => []),
  };
  const manifest = parseRepoManifest({
    project: 'demo',
    git: { provider: 'github', baseBranch: 'main', issues: true },
    orders: {
      label: 'genba:order',
      syncStatusLabels: overrides.syncStatusLabels ?? true,
    },
  });
  const job: JobContext = {
    cellId: 'cell_1',
    repoRoot: '/repo',
    selfCommand: [],
    git,
    fs: fsFields as FsPort,
    runner: {} as JobContext['runner'],
    catalog: {} as JobContext['catalog'],
    operator: {} as JobContext['operator'],
    rootLock: {
      withLock: async (_dataDir, _signal, work) => work(),
    },
    forgeOf: () => forge,
    note: vi.fn(async (action: string, detail?: string) => {
      notes.push(`${action}:${detail ?? ''}`);
    }),
    trackRunner: vi.fn(async () => undefined),
    signal: new AbortController().signal,
    deliver: true,
    skipMemoryAutoUpdate: true,
    assignment: {
      project: {
        id: 'default',
        name: 'default',
        adapter: 'git-forge',
        rootPath: '/repo',
        configJson: null,
      },
      job: {
        id: 'job_1',
        projectId: 'default',
        orderId: 'ord_1',
        stepId: 'step_1',
        cellId: 'cell_1',
        stationId: 'deliver',
        attempt: 1,
        status: 'running',
        runner: null,
        model: null,
        tier: null,
        durationMs: null,
        session: null,
        costUsd: null,
        usage: null,
        startedAt: '2026-12-29T00:00:00.000Z',
        finishedAt: null,
      },
      order: {
        id: 'ord_1',
        projectId: 'default',
        slug: '42-demo',
        title: 'Demo Order',
        body: 'Implement demo.',
        line: 'standard',
        type: 'feat',
        priority: 'medium',
        status: 'running',
        parentSlug: null,
        planId: overrides.planId ?? null,
        issueNumber:
          overrides.issueNumber === undefined ? 42 : overrides.issueNumber,
        issueUrl:
          overrides.issueUrl === undefined
            ? 'https://github.com/acme/app/issues/42'
            : overrides.issueUrl,
        prUrl: null,
        prNumber: null,
        externalRef: null,
        inputJson: null,
        artifactJson: null,
        resetWorkspace: false,
        prOutcome: null,
        createdAt: '2026-12-29T00:00:00.000Z',
        updatedAt: '2026-12-29T00:00:00.000Z',
        startedAt: '2026-12-29T00:00:00.000Z',
        deliveredAt: null,
        mergedAt: null,
        runOptions: null,
      },
      steps: [
        {
          id: 'step_build',
          projectId: 'default',
          orderId: 'ord_1',
          stationId: 'build',
          status: 'failed',
          attemptsUsed: 2,
          maxAttempts: 2,
          evidence: [],
          startedAt: '2026-12-29T00:00:00.000Z',
          finishedAt: '2026-12-29T00:01:00.000Z',
        },
      ],
      jobs: [
        {
          id: 'job_build_1',
          projectId: 'default',
          orderId: 'ord_1',
          stepId: 'step_build',
          cellId: 'cell_1',
          stationId: 'build',
          attempt: 1,
          status: 'failed',
          runner: 'claude',
          model: 'sonnet',
          tier: null,
          durationMs: 12000,
          session: null,
          costUsd: null,
          usage: null,
          startedAt: '2026-12-29T00:00:00.000Z',
          finishedAt: '2026-12-29T00:00:12.000Z',
        },
      ],
      parentBranch: null,
      freshWorktree: false,
      feedback: null,
      incident: {
        id: 'inc_1',
        reason: 'operator_blocked',
        stationId: 'build',
        summary: 'failed at /repo/src/index.ts',
        diagnosis:
          overrides.diagnosis === undefined
            ? 'check /repo/src/index.ts'
            : overrides.diagnosis,
      },
    },
    manifest,
    line: LINE,
  };
  return { job, git, notes };
};

describe('issue delivery and escalation', () => {
  it('adds Closes #N to compact delivered PR body, posts run record comment on issue, skips orders/*.md deletion, and syncs delivered labels', async () => {
    const { forge, publishCalls, commentCalls, labelCalls } = makeForge();
    const { job, git } = makeJob(forge, {
      issueNumber: 42,
      files: {
        '/repo/.worktrees/42-demo/.cell/build/prompt.md':
          '# Role: Builder\n\nWork in /repo/src/index.ts',
        '/repo/.worktrees/42-demo/.cell/build/report.md':
          'Implemented demo in /repo/src/index.ts',
      },
    });

    const run = await runDeliverStation(job, WORKSPACE);

    expect(run.outcome.kind).toBe('passed');
    expect(git.removeTracked).not.toHaveBeenCalled();
    expect(publishCalls).toHaveLength(1);
    const prBody = publishCalls[0]!.body.full;
    expect(prBody).toContain('Closes #42');
    expect(prBody).toContain('Run: 1 step | 12s');
    expect(prBody).not.toContain('<summary>Work order</summary>');
    expect(prBody).not.toContain('<summary>Stations</summary>');
    expect(prBody).not.toContain('<summary>Agent runs</summary>');
    expect(prBody).not.toContain('<summary>Builder report</summary>');
    expect(prBody).not.toContain('<summary>Audit output</summary>');
    expect(publishCalls[0]!.body.fit(500)).toContain('Closes #42');
    expect(commentCalls).toHaveLength(1);
    expect(commentCalls[0]!.issueNumber).toBe(42);
    expect(commentCalls[0]!.body).toContain('- Line: `standard`');
    expect(commentCalls[0]!.body).toContain('## Stations');
    expect(commentCalls[0]!.body).toContain('## Agent runs');
    expect(commentCalls[0]!.body).toContain(
      '<summary>Prompt: `build`</summary>',
    );
    expect(commentCalls[0]!.body).toContain('<repo>/src/index.ts');
    expect(commentCalls[0]!.body).not.toContain('/repo/src/index.ts');
    expect(commentCalls[0]!.body).not.toContain('\\#');
    expect(commentCalls[0]!.body).toContain(
      '<summary>Builder report</summary>',
    );
    expect(labelCalls).toEqual([
      {
        cwd: '/repo',
        issueNumber: 42,
        add: [expect.objectContaining({ name: 'genba:delivered' })],
        remove: ['genba:queued', 'genba:running', 'genba:blocked'],
      },
    ]);
    expect(git.releaseRemoteLock).toHaveBeenCalledWith(
      '/repo',
      'refs/genba/locks/order-42',
    );
  });

  it('skips run record comment with a warning when a secret appears in a prompt', async () => {
    const { forge, publishCalls, commentCalls } = makeForge();
    const { job, notes } = makeJob(forge, {
      issueNumber: 42,
      files: {
        '/repo/.worktrees/42-demo/.cell/build/prompt.md': `token=${FAKE_GITHUB_TOKEN}`,
      },
    });

    const run = await runDeliverStation(job, WORKSPACE);

    expect(run.outcome).toMatchObject({
      kind: 'passed',
      warning: expect.stringContaining('secret found'),
    });
    expect(publishCalls).toHaveLength(1);
    expect(commentCalls).toHaveLength(0);
    expect(notes.some((note) => note.includes('comment warning'))).toBe(true);
  });

  it('records a warning instead of failing delivery when run record commentIssue throws', async () => {
    const { forge } = makeForge();
    forge.commentIssue = vi.fn(async () => {
      throw new Error('comment API down');
    });
    const { job, notes } = makeJob(forge, { issueNumber: 42 });

    const run = await runDeliverStation(job, WORKSPACE);

    expect(run.outcome).toMatchObject({
      kind: 'passed',
      warning: expect.stringContaining('comment API down'),
    });
    expect(notes.some((note) => note.includes('comment warning'))).toBe(true);
  });

  it('splits oversized prompts across multiple comments on delivery', async () => {
    const { forge, commentCalls } = makeForge();
    const { job } = makeJob(forge, {
      issueNumber: 42,
      files: {
        '/repo/.worktrees/42-demo/.cell/build/prompt.md': 'x'.repeat(70_000),
      },
    });

    const run = await runDeliverStation(job, WORKSPACE);

    expect(run.outcome.kind).toBe('passed');
    expect(commentCalls.length).toBeGreaterThan(1);
    for (const call of commentCalls) {
      expect(Buffer.byteLength(call.body)).toBeLessThanOrEqual(65_536);
    }
  });

  it('keeps the plan lock until all open plan issues are delivered', async () => {
    const { forge } = makeForge();
    forge.listIssues = vi.fn(async () => [
      {
        number: 42,
        url: 'https://github.com/acme/app/issues/42',
        title: 'Part 1',
        body: '',
        state: 'open' as const,
        labels: ['genba:order', 'genba:plan:alpha', 'genba:delivered'],
        updatedAt: '2026-12-31T00:00:00.000Z',
      },
      {
        number: 43,
        url: 'https://github.com/acme/app/issues/43',
        title: 'Part 2',
        body: '',
        state: 'open' as const,
        labels: ['genba:order', 'genba:plan:alpha', 'genba:running'],
        updatedAt: '2026-12-31T00:00:00.000Z',
      },
    ]);
    const { job, git } = makeJob(forge, { issueNumber: 42, planId: 'alpha' });

    const run = await runDeliverStation(job, WORKSPACE);

    expect(run.outcome.kind).toBe('passed');
    expect(git.releaseRemoteLock).not.toHaveBeenCalled();

    forge.listIssues = vi.fn(async () => [
      {
        number: 43,
        url: 'https://github.com/acme/app/issues/43',
        title: 'Part 2',
        body: '',
        state: 'open' as const,
        labels: ['genba:order', 'genba:plan:alpha', 'genba:delivered'],
        updatedAt: '2026-12-31T00:00:00.000Z',
      },
    ]);
    const second = makeJob(forge, { issueNumber: 42, planId: 'alpha' });
    await runDeliverStation(second.job, WORKSPACE);
    expect(second.git.releaseRemoteLock).toHaveBeenCalledWith(
      '/repo',
      'refs/genba/locks/plan-alpha',
    );
  });

  it('logs a warning instead of failing delivery when label sync throws', async () => {
    const { forge } = makeForge();
    forge.setIssueLabels = vi.fn(async () => {
      throw new Error('rate limited');
    });
    const { job, notes } = makeJob(forge, { issueNumber: 42 });

    const run = await runDeliverStation(job, WORKSPACE);

    expect(run.outcome).toMatchObject({
      kind: 'passed',
      warning: expect.stringContaining('rate limited'),
    });
    expect(notes.some((note) => note.includes('label warning'))).toBe(true);
  });

  it('skips label sync when manifest.orders.syncStatusLabels is false', async () => {
    const { forge, labelCalls } = makeForge();
    const { job } = makeJob(forge, {
      issueNumber: 42,
      syncStatusLabels: false,
    });

    const warnings = await syncIssueStatusLabels(job, 'running');

    expect(warnings).toEqual([]);
    expect(labelCalls).toEqual([]);
  });

  it('comments directly on the order issue without Work Order and sets genba:blocked on escalation', async () => {
    const { forge, publishCalls, commentCalls, andonCalls, labelCalls } =
      makeForge();
    const { job } = makeJob(forge, {
      issueNumber: 42,
      files: {
        '/repo/.worktrees/42-demo/.cell/build/gate.log':
          'FAIL at /repo/src/index.ts referencing .cell/build/step.log',
      },
    });

    const run = await runEscalation(job);

    expect(run.outcome).toMatchObject({
      kind: 'escalated',
      issueUrl: 'https://github.com/acme/app/issues/42',
    });
    expect(andonCalls).toHaveLength(0);
    expect(publishCalls).toHaveLength(1);
    expect(publishCalls[0]!.body.full).toContain('## Work Order');
    expect(commentCalls).toHaveLength(1);
    expect(commentCalls[0]!.issueNumber).toBe(42);
    expect(commentCalls[0]!.body).not.toContain('## Work Order');
    expect(commentCalls[0]!.body).toContain('## Stations');
    expect(commentCalls[0]!.body).toContain('## Agent Runs');
    expect(commentCalls[0]!.body).toContain('<summary>Failure log</summary>');
    expect(commentCalls[0]!.body).toContain('<repo>/src/index.ts');
    expect(commentCalls[0]!.body).not.toContain('.cell/');
    expect(labelCalls).toEqual([
      {
        cwd: '/repo',
        issueNumber: 42,
        add: [expect.objectContaining({ name: 'genba:blocked' })],
        remove: ['genba:queued', 'genba:running', 'genba:delivered'],
      },
    ]);
  });

  it('falls back to upsertAndonIssue with Work Order when issueNumber is null', async () => {
    const { forge, commentCalls, andonCalls } = makeForge();
    const { job } = makeJob(forge, { issueNumber: null, issueUrl: null });

    const run = await runEscalation(job);

    expect(run.outcome).toMatchObject({
      kind: 'escalated',
      issueUrl: 'https://github.com/acme/app/issues/100',
    });
    expect(commentCalls).toHaveLength(0);
    expect(andonCalls).toHaveLength(1);
    const andonSpec = andonCalls[0] as { body: Array<{ heading: string }> };
    expect(andonSpec.body.some((s) => s.heading === 'Work Order')).toBe(true);
  });

  it('stops escalation push and publish when a secret appears in the failing log', async () => {
    const { forge, publishCalls, commentCalls, andonCalls } = makeForge();
    const { job } = makeJob(forge, {
      issueNumber: 42,
      files: {
        '/repo/.worktrees/42-demo/.cell/build/gate.log': `token=${FAKE_GITHUB_TOKEN}`,
      },
    });

    const run = await runEscalation(job);

    expect(run.outcome).toMatchObject({
      kind: 'escalated',
      issueUrl: null,
      draftPrUrl: null,
      warning: expect.stringContaining('secret found'),
    });
    expect(publishCalls).toHaveLength(0);
    expect(commentCalls).toHaveLength(0);
    expect(andonCalls).toHaveLength(0);
  });
});
