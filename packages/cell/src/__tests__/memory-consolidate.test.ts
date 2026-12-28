import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeFs } from '@repo/os-kit/fs/node-fs';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import { parseRepoManifest } from '@repo/line/manifest';
import { BUILTIN_ROLES } from '../builtin/registry.ts';
import { consolidationPlanOf } from '../domain/memory.ts';
import { parseRole, renderRole, validateRoleGuards } from '../domain/role.ts';
import type { JobContext, Workspace } from '../runtime/context.ts';
import { guardViolations } from '../runtime/guard-validator.ts';
import type { GitPort } from '../ports/git.port.ts';

const tempDirs: string[] = [];

const makeRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'genba-consolidate-cell-'));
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

const commit = (root: string, message: string): string => {
  execFileSync('git', ['add', '--all'], { cwd: root });
  execFileSync('git', ['commit', '-m', message], { cwd: root });
  return execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('consolidator role', () => {
  it('parses built-in consolidator role with expected outputs and guards', () => {
    const role = parseRole(BUILTIN_ROLES.consolidator);

    expect(role.prompt.id).toBe('consolidator');
    expect(role.prompt.stage).toBe('runtime');
    expect(role.config.guards.requireDiff).toBe(false);
    expect(role.config.guards.allowPaths).toEqual(['.genba/memory/**']);
    expect(role.config.outputs['report']?.file).toBe('report.md');
    expect(role.config.outputs['commit']).toMatchObject({
      file: 'commit.txt',
      format: 'conventional',
    });

    const rendered = renderRole(role, {
      order: 'Consolidate against abc1234',
      checks: 'none',
      feedback: 'none',
      operatorCommand: 'genba operator',
    });
    expect(rendered).toContain('Consolidate against abc1234');
    expect(rendered).toContain('genba operator done');
  });

  it('rejects edits outside memory dir and invalid commit format', () => {
    const role = parseRole(BUILTIN_ROLES.consolidator);

    const violations = validateRoleGuards(
      role,
      {
        changedPaths: ['src/index.ts'],
        orderPaths: ['src/index.ts'],
        outputs: {
          'report.md': '- updated',
          'commit.txt': 'bad subject line',
        },
      },
      'write',
    );

    expect(violations).toEqual(
      expect.arrayContaining([
        expect.stringContaining('outside allowed paths'),
        expect.stringContaining('conventional'),
      ]),
    );
  });

  it('enforces custom memory.dir and forbids decisions edits in guardViolations', async () => {
    const role = parseRole(BUILTIN_ROLES.consolidator);
    const workspace: Workspace = {
      path: '/repo/.worktrees/consolidate',
      branch: 'genba/consolidate',
      baseBranch: 'main',
      baseSha: 'aaaaaaa',
    };
    const fsFields: Partial<JobContext['fs']> = {
      exists: async () => true,
      readText: async (path: string) =>
        path.endsWith('commit.txt')
          ? 'docs(memory): consolidate repo knowledge\n'
          : '- updated\n',
      filesAt: async () => [],
    };
    const git: Partial<GitPort> = {
      currentBranch: async () => workspace.branch,
      changedPaths: async () => [
        'docs/memory/knowledge/index.md',
        'docs/memory/decisions/001-keep.md',
      ],
    };
    const jobFields: Partial<JobContext> = {
      manifest: parseRepoManifest({
        project: 'demo',
        memory: { enabled: true, dir: 'docs/memory', autoUpdate: false },
      }),
      fs: fsFields as JobContext['fs'],
      git: git as GitPort,
    };
    const job = jobFields as JobContext;

    const violations = await guardViolations(job, {
      role,
      workspace,
      stationDir: '/repo/.worktrees/consolidate/.cell/consolidate',
      permission: 'write',
      startSha: 'aaaaaaa',
    });

    expect(violations.some((v) => v.includes('knowledge/index.md'))).toBe(
      false,
    );
    expect(violations.some((v) => v.includes('decisions/001-keep.md'))).toBe(
      true,
    );
  });
});

describe('consolidationPlanOf', () => {
  it('reports up-to-date when knowledge is verified at current base with no new notes or problems', async () => {
    const root = makeRepo();
    write(root, 'src/app.ts', 'export const app = 1;\n');
    const sha = commit(root, 'feat: initial');
    write(
      root,
      '.genba/memory/knowledge/index.md',
      `---\ntitle: Index\nsummary: Map\nsources: [src/app.ts]\npaths: [src/app.ts]\nverifiedAt: ${sha}\n---\n# Index\n`,
    );
    const finalSha = commit(root, 'docs(memory): verify index');

    const plan = await consolidationPlanOf({
      fs: createNodeFs(),
      process: createProcessAdapter(),
      root,
      memoryDir: '.genba/memory',
      baseRef: 'main',
    });

    expect(plan).toEqual({
      baseRef: 'main',
      baseShortSha: finalSha,
      staleKnowledge: [],
      unconsolidatedNotes: [],
      unconsolidatedDecisions: [],
      problems: [],
      needsConsolidation: false,
    });
  });

  it('finds stale knowledge, unconsolidated notes/decisions, and problems', async () => {
    const root = makeRepo();
    write(root, 'src/app.ts', 'export const app = 1;\n');
    const verifiedSha = commit(root, 'feat: initial');
    write(
      root,
      '.genba/memory/knowledge/app.md',
      `---\ntitle: App\nsummary: App docs\nsources: [src/app.ts]\npaths: [src/app.ts]\nverifiedAt: ${verifiedSha}\n---\n[Gone](./missing.md)\n`,
    );
    write(
      root,
      '.genba/memory/knowledge/unverified.md',
      '---\ntitle: Unverified\nsummary: Missing sha\nsources: [src/app.ts]\n---\n# Unverified\n',
    );
    write(root, 'src/app.ts', 'export const app = 2;\n');
    write(
      root,
      '.genba/memory/notes/core/20261201-010000-tip.md',
      '---\ntitle: Tip\nsummary: Useful tip\nsources: [src/app.ts]\n---\n# Tip\n',
    );
    write(
      root,
      '.genba/memory/decisions/20261201-020000-choice.md',
      '---\nsummary: Choice\nwhy: Simplicity\n---\n# Choice\n',
    );
    const headSha = commit(root, 'feat: update app and memory');

    const plan = await consolidationPlanOf({
      fs: createNodeFs(),
      process: createProcessAdapter(),
      root,
      memoryDir: '.genba/memory',
      baseRef: 'main',
    });

    expect(plan.baseShortSha).toBe(headSha);
    expect(plan.needsConsolidation).toBe(true);
    expect(plan.staleKnowledge).toEqual([
      '.genba/memory/knowledge/app.md',
      '.genba/memory/knowledge/unverified.md',
    ]);
    expect(plan.unconsolidatedNotes).toEqual([
      '.genba/memory/notes/core/20261201-010000-tip.md',
    ]);
    expect(plan.unconsolidatedDecisions).toEqual([
      '.genba/memory/decisions/20261201-020000-choice.md',
    ]);
    expect(plan.problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining('broken memory link "./missing.md"'),
      ]),
    );
  });
});
