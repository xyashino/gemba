import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import { createNodeFs } from '@repo/host/fs/node-fs';
import type { FsPort, LockPort } from '@repo/host/ports/fs.port';
import { createProcessAdapter } from '@repo/host/process/spawn';
import type { LineDefinition } from '@repo/line/line';
import { parseRepoManifest } from '@repo/line/manifest';
import { DELIVER_STATION } from '@repo/line/stations';
import type { RunnerCatalogPort, RunnerPort } from '@repo/runners/runner.port';
import { BUILTIN_ROLES } from '../builtin/registry.ts';
import { consolidationPlanOf } from '../domain/memory.ts';
import { parseRole, validateRoleGuards } from '../domain/role.ts';
import type { ForgePort } from '../ports/forge.port.ts';
import type { GitPort } from '../ports/git.port.ts';
import type { OperatorEndpointPort } from '../ports/operator.port.ts';
import type { JobContext, Workspace } from '../runtime/context.ts';
import { guardViolations } from '../runtime/guard-validator.ts';
import { runDeliverStation } from '../runtime/station-deliver.ts';

const tempDirs: string[] = [];

const makeRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cell-consolidate-'));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'genba test'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'genba-test@example.invalid'], {
    cwd: dir,
  });
  return dir;
};

const write = (root: string, path: string, content: string): void => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), content);
};

const git = (root: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const workspace: Workspace = {
  path: '/repo/.worktrees/consolidate',
  branch: 'genba/consolidate-memory',
  baseBranch: 'main',
  baseSha: 'a1b2c3d',
};

const assignment: JobAssignment = {
  job: {
    id: 'job-1',
    orderId: 'order-1',
    stepId: 'step-1',
    cellId: 'once-1',
    stationId: DELIVER_STATION,
    attempt: 1,
    status: 'claimed',
    runner: null,
    model: null,
    tier: null,
    durationMs: null,
    session: null,
    costUsd: null,
    usage: null,
    startedAt: '2026-12-27T10:00:00.000Z',
    finishedAt: null,
  },
  order: {
    id: 'order-1',
    slug: 'consolidate-memory',
    title: 'Consolidate repo memory',
    body: 'Consolidate notes and decisions',
    line: 'memory-consolidate',
    priority: 'medium',
    type: 'docs',
    status: 'running',
    parentSlug: null,
    planId: null,
    prUrl: null,
    prNumber: null,
    prOutcome: null,
    createdAt: '2026-12-27T10:00:00.000Z',
    updatedAt: '2026-12-27T10:00:00.000Z',
    startedAt: '2026-12-27T10:00:00.000Z',
    deliveredAt: null,
    mergedAt: null,
  },
  steps: [],
  jobs: [],
  parentBranch: null,
  freshWorktree: false,
  feedback: null,
  incident: null,
};

const fakeFs = (files: Record<string, string> = {}): FsPort => {
  const store = new Map(Object.entries(files));
  const fields: Partial<FsPort> = {
    exists: async (path) => store.has(path),
    readText: async (path) => store.get(path) ?? '',
    writeText: async (path, text) => {
      store.set(path, text);
    },
    appendText: async (path, text) => {
      store.set(path, `${store.get(path) ?? ''}${text}`);
    },
    remove: async (path) => {
      store.delete(path);
    },
    removeDir: async () => undefined,
    list: async () => [],
    filesAt: async (dir) =>
      [...store.keys()].filter(
        (path) => path === dir || path.startsWith(`${dir}/`),
      ),
  };
  return fields as FsPort;
};

describe('consolidator role', () => {
  it('parses builtin consolidator with expected outputs and guards', () => {
    const role = parseRole(BUILTIN_ROLES.consolidator);

    expect(role.prompt.id).toBe('consolidator');
    expect(role.config.rules).toEqual([]);
    expect(role.config.skills).toEqual([]);
    expect(role.config.guards.requireDiff).toBe(false);
    expect(role.config.guards.allowPaths).toEqual(['.genba/memory/**']);
    expect(role.config.outputs['report']).toEqual({ file: 'report.md' });
    expect(role.config.outputs['commit']).toEqual({
      file: 'commit.txt',
      format: 'conventional',
    });
  });

  it('rejects edits outside .genba/memory/** and non-conventional commits', () => {
    const role = parseRole(BUILTIN_ROLES.consolidator);

    const violations = validateRoleGuards(
      role,
      {
        changedPaths: ['src/app.ts'],
        orderPaths: ['src/app.ts'],
        outputs: {
          'report.md': '- updated',
          'commit.txt': 'update memory',
        },
      },
      'write',
    );

    expect(violations).toContainEqual(
      expect.stringContaining('outside allowed paths'),
    );
    expect(violations).toContainEqual(expect.stringContaining('conventional'));
  });

  it('rewrites consolidator allowPaths for custom manifest.memory.dir', async () => {
    const role = parseRole(BUILTIN_ROLES.consolidator);
    const fs = fakeFs({
      [`${workspace.path}/docs/memory/knowledge/index.md`]:
        '---\ntitle: Index\nsummary: Map\nsources: [README.md]\n---\n# Index\n',
      [`${workspace.path}/README.md`]: '# Demo\n',
      [`${workspace.path}/.cell/consolidate/report.md`]: '- done\n',
      [`${workspace.path}/.cell/consolidate/commit.txt`]:
        'docs(memory): consolidate repo knowledge\n\n- Update index\n',
    });
    const gitFields: Partial<GitPort> = {
      currentBranch: async () => workspace.branch,
      changedPaths: async () => ['docs/memory/knowledge/index.md'],
    };
    const gitStub = gitFields as GitPort;
    const job = {
      manifest: parseRepoManifest({
        project: 'demo',
        memory: { enabled: true, dir: 'docs/memory', autoUpdate: false },
      }),
      fs,
      git: gitStub,
    } as JobContext;

    const allowed = await guardViolations(job, {
      role,
      workspace,
      stationDir: `${workspace.path}/.cell/consolidate`,
      permission: 'write',
      startSha: 'a1b2c3d',
      stationId: 'consolidate',
    });
    expect(allowed).toEqual([]);

    const outsideGitFields: Partial<GitPort> = {
      currentBranch: async () => workspace.branch,
      changedPaths: async () => ['.genba/memory/knowledge/index.md'],
    };
    const outsideJob = {
      ...job,
      git: outsideGitFields as GitPort,
    };
    const denied = await guardViolations(outsideJob, {
      role,
      workspace,
      stationDir: `${workspace.path}/.cell/consolidate`,
      permission: 'write',
      startSha: 'a1b2c3d',
      stationId: 'consolidate',
    });
    expect(denied).toContainEqual(expect.stringContaining('docs/memory/**'));
  });
});

describe('skipMemoryAutoUpdate during delivery', () => {
  it('skips runMemoryAutoUpdate while still publishing the PR', async () => {
    const onRunnerStart = vi.fn();
    const publishPr = vi.fn(async () => ({
      url: 'https://example.invalid/pr/42',
      number: 42,
      warnings: [],
    }));
    const gitFields: Partial<GitPort> = {
      currentBranch: async () => workspace.branch,
      headSha: async () => 'deadbeef',
      hasAuthorIdentity: async () => true,
      isClean: async () => true,
      changedPaths: async () => [],
      addedPaths: async () => [],
      commitCountSince: async () => 1,
      commitsSince: async () => [],
      diffSince: async () => '',
      removeTracked: vi.fn(async () => true),
      push: vi.fn(async () => undefined),
      worktreeRemove: vi.fn(async () => undefined),
      commitAll: vi.fn(async () => undefined),
      resetHard: vi.fn(async () => undefined),
      discardChanges: vi.fn(async () => undefined),
    };
    const gitStub = gitFields as GitPort;
    const lineFields: Partial<LineDefinition> = {
      name: 'memory-consolidate',
      stations: [],
      deliver: {
        to: 'new-pr',
        commit: 'consolidate.commit',
        report: 'consolidate.report',
        requireAdr: false,
      },
    };
    const forgeFields: Partial<ForgePort> = { publishPr };
    const job: JobContext = {
      cellId: 'once-1',
      repoRoot: '/repo',
      assignment,
      manifest: parseRepoManifest({
        project: 'demo',
        memory: { enabled: true, autoUpdate: true },
      }),
      line: lineFields as LineDefinition,
      fs: fakeFs(),
      git: gitStub,
      rootLock: {} as LockPort,
      runner: {
        start: async () => {
          onRunnerStart();
          return { id: 'run-1', pid: 1 };
        },
        abort: async () => true,
        wait: async () => ({ exitCode: 0 }),
      } as RunnerPort,
      catalog: {} as RunnerCatalogPort,
      operator: {} as OperatorEndpointPort,
      forgeOf: () => forgeFields as ForgePort,
      selfCommand: ['genba'],
      signal: new AbortController().signal,
      skipOrderRemoval: true,
      skipMemoryAutoUpdate: true,
      note: async () => undefined,
      trackRunner: async () => undefined,
    };

    const run = await runDeliverStation(job, workspace);

    expect(run.outcome).toMatchObject({
      kind: 'passed',
      prUrl: 'https://example.invalid/pr/42',
    });
    expect(onRunnerStart).not.toHaveBeenCalled();
    expect(publishPr).toHaveBeenCalledTimes(1);
    expect(gitStub.push).toHaveBeenCalledTimes(1);
  });
});

describe('consolidationPlanOf', () => {
  it('returns up-to-date when all knowledge pages are verified and no notes or decisions changed', async () => {
    const root = makeRepo();
    write(root, 'src/a.ts', 'export const a = 1;\n');
    git(root, 'add', '--all');
    git(root, 'commit', '-m', 'feat: initial');
    const sha = git(root, 'rev-parse', '--short=7', 'HEAD');
    write(
      root,
      '.genba/memory/knowledge/a.md',
      `---\ntitle: A\nsummary: Module A\nsources: [src/a.ts]\npaths: [src/a.ts]\nverifiedAt: ${sha}\n---\n# A\n`,
    );
    git(root, 'add', '--all');
    git(root, 'commit', '-m', 'docs(memory): verify a');

    const plan = await consolidationPlanOf({
      fs: createNodeFs(),
      process: createProcessAdapter(),
      root,
      memoryDir: '.genba/memory',
      baseRef: 'HEAD',
    });

    expect(plan.needsConsolidation).toBe(false);
    expect(plan.staleKnowledge).toEqual([]);
    expect(plan.unconsolidatedNotes).toEqual([]);
    expect(plan.unconsolidatedDecisions).toEqual([]);
    expect(plan.problems).toEqual([]);
  });

  it('detects stale knowledge, unconsolidated notes/decisions, and broken links', async () => {
    const root = makeRepo();
    write(root, 'src/a.ts', 'export const a = 1;\n');
    git(root, 'add', '--all');
    git(root, 'commit', '-m', 'feat: initial');
    const firstSha = git(root, 'rev-parse', '--short=7', 'HEAD');

    write(root, 'src/a.ts', 'export const a = 2;\n');
    write(
      root,
      '.genba/memory/knowledge/a.md',
      `---\ntitle: A\nsummary: Module A\nsources: [src/a.ts]\npaths: [src/a.ts]\nverifiedAt: ${firstSha}\n---\n[Gone](./missing.md)\n`,
    );
    write(
      root,
      '.genba/memory/knowledge/b.md',
      '---\ntitle: B\nsummary: Module B\nsources: [src/a.ts]\n---\n# B\n',
    );
    write(
      root,
      '.genba/memory/notes/core/20261227-100000-tip.md',
      '---\ntitle: Tip\nsummary: Useful tip\nsources: [src/a.ts]\npaths: [src/a.ts]\n---\n# Tip\n',
    );
    write(
      root,
      '.genba/memory/decisions/20261227-100000-genba-add-tip.md',
      '---\nsummary: Add tip\nwhy: Needed clarity\n---\n\n- Keep tip\n',
    );
    git(root, 'add', '--all');
    git(root, 'commit', '-m', 'feat: add changes');

    const plan = await consolidationPlanOf({
      fs: createNodeFs(),
      process: createProcessAdapter(),
      root,
      memoryDir: '.genba/memory',
      baseRef: 'HEAD',
    });

    expect(plan.needsConsolidation).toBe(true);
    expect(plan.staleKnowledge).toEqual([
      {
        path: '.genba/memory/knowledge/a.md',
        verifiedAt: firstSha,
        reason: 'paths-changed',
      },
      {
        path: '.genba/memory/knowledge/b.md',
        verifiedAt: null,
        reason: 'missing-verified-at',
      },
    ]);
    expect(plan.unconsolidatedNotes).toEqual([
      '.genba/memory/notes/core/20261227-100000-tip.md',
    ]);
    expect(plan.unconsolidatedDecisions).toEqual([
      '.genba/memory/decisions/20261227-100000-genba-add-tip.md',
    ]);
    expect(plan.problems).toContainEqual(
      expect.stringContaining('broken memory link "./missing.md"'),
    );
  });
});
