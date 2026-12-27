import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import { createNodeFs } from '@repo/os-kit/fs/node-fs';
import { parseRepoManifest } from '@repo/line/manifest';
import type { LineDefinition } from '@repo/line/line';
import { knowledgeIndexOf, notesIndexOf } from '../domain/guidance.ts';
import { parseRole, validateRoleGuards } from '../domain/role.ts';
import type { JobContext } from '../runtime/context.ts';
import { guardViolations } from '../runtime/guard-validator.ts';
import { promptFooter } from '../runtime/prompt.ts';
import type { GitPort } from '../ports/git.port.ts';

const BUILTIN_ROLES_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../builtin/roles',
);
const readBuiltinRole = (group: 'builtin' | 'suggest', name: string): string =>
  readFileSync(join(BUILTIN_ROLES_DIR, group, name, 'ROLE.md'), 'utf8');

const tempDirs: string[] = [];

const makeRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'genba-memory-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('memory guidance and kaizen role guards', () => {
  it('indexes markdown wiki pages and renders a compact Memory section in promptFooter', async () => {
    const repo = makeRepo();
    mkdirSync(join(repo, '.genba/memory/knowledge'), { recursive: true });
    mkdirSync(join(repo, '.genba/memory/sessions'), { recursive: true });
    writeFileSync(join(repo, '.genba/memory/sessions/ord-1.md'), '# Run');
    writeFileSync(
      join(repo, '.genba/memory/knowledge/factory.md'),
      [
        '---',
        'title: Factory scheduling',
        'summary: Claim locks and retry limits',
        'paths: [packages/factory/**]',
        '---',
        '# Factory scheduling',
      ].join('\n'),
    );

    const pages = await knowledgeIndexOf(createNodeFs(), repo, '.genba/memory');
    const footer = promptFooter(
      {
        guidance: {
          rules: [],
          skills: [],
          memory: { dir: '.genba/memory', pages },
          fallback: [],
        },
        role: parseRole(readBuiltinRole('suggest', 'builder')),
        workspace: {
          path: repo,
          branch: 'genba/test',
          baseBranch: 'main',
          baseSha: 'abc1234',
        },
        stationDir: join(repo, '.cell/build'),
        operatorCommand: 'genba operator',
        inputs: [],
      },
      ['done'],
    );

    expect(footer).toContain('## Memory');
    expect(footer).toContain(
      '- `.genba/memory/knowledge/factory.md` - Factory scheduling: Claim locks and retry limits [packages/factory/**]',
    );
    expect(footer).toContain('Search `.genba/memory/notes/`');
    expect(footer).not.toContain('Recent matching notes:');
    expect(footer).not.toContain('sessions/ord-1.md');
  });

  it('indexes notes pages and renders Recent matching notes only when non-empty', async () => {
    const repo = makeRepo();
    mkdirSync(join(repo, '.genba/memory/knowledge'), { recursive: true });
    mkdirSync(join(repo, '.genba/memory/notes/cell'), { recursive: true });
    writeFileSync(
      join(repo, '.genba/memory/notes/cell/20261220-100000-guard.md'),
      [
        '---',
        'title: Append-only guard',
        'summary: Blocks edits to existing files',
        'paths: [packages/cell/**]',
        '---',
        '# Append-only guard',
      ].join('\n'),
    );

    const notes = await notesIndexOf(createNodeFs(), repo, '.genba/memory');
    expect(notes.map((note) => note.path)).toEqual([
      '.genba/memory/notes/cell/20261220-100000-guard.md',
    ]);

    const footer = promptFooter(
      {
        guidance: {
          rules: [],
          skills: [],
          memory: { dir: '.genba/memory', pages: [], notes },
          fallback: [],
        },
        role: parseRole(readBuiltinRole('suggest', 'builder')),
        workspace: {
          path: repo,
          branch: 'genba/test',
          baseBranch: 'main',
          baseSha: 'abc1234',
        },
        stationDir: join(repo, '.cell/build'),
        operatorCommand: 'genba operator',
        inputs: [],
      },
      ['done'],
    );

    expect(footer).toContain('## Memory');
    expect(footer).toContain('Recent matching notes:');
    expect(footer).toContain(
      '- `.genba/memory/notes/cell/20261220-100000-guard.md` - Append-only guard: Blocks edits to existing files [packages/cell/**]',
    );
  });

  it('rejects knowledge edits, existing-file edits, and non-memory edits for built-in kaizen', () => {
    const kaizen = parseRole(readBuiltinRole('builtin', 'kaizen'));

    expect(kaizen.config.guards.appendOnly).toBe(true);

    const violations = validateRoleGuards(
      kaizen,
      {
        changedPaths: [
          '.genba/memory/knowledge/index.md',
          '.genba/memory/notes/cell/existing.md',
          '.genba/memory/notes/cell/20261220-120000-new.md',
          'packages/factory/src/app.ts',
        ],
        orderPaths: [
          '.genba/memory/knowledge/index.md',
          '.genba/memory/notes/cell/existing.md',
          '.genba/memory/notes/cell/20261220-120000-new.md',
          'packages/factory/src/app.ts',
        ],
        existingPaths: new Set([
          '.genba/memory/knowledge/index.md',
          '.genba/memory/notes/cell/existing.md',
        ]),
        outputs: {
          'report.md': '- added note',
        },
      },
      'write',
    );

    expect(violations).toContain(
      'path ".genba/memory/knowledge/index.md" is forbidden by pattern ".genba/memory/knowledge/**"',
    );
    expect(violations).toContain(
      'path ".genba/memory/notes/cell/existing.md" cannot be modified or deleted (append-only role "kaizen")',
    );
    expect(violations).toContain(
      'path "packages/factory/src/app.ts" is outside allowed paths (.genba/memory/notes/**, .genba/memory/decisions/**)',
    );
    expect(violations.some((v) => v.includes('20261220-120000-new.md'))).toBe(
      false,
    );
  });

  it('enforces append-only and no-knowledge rules dynamically for custom manifest.memory.dir', async () => {
    const repo = makeRepo();
    const memoryDir = 'docs/memory';
    mkdirSync(join(repo, memoryDir, 'knowledge'), { recursive: true });
    mkdirSync(join(repo, memoryDir, 'notes/cell'), { recursive: true });
    mkdirSync(join(repo, '.cell/memory'), { recursive: true });
    writeFileSync(join(repo, 'src.ts'), 'export {};\n');
    writeFileSync(join(repo, memoryDir, 'knowledge/bad.md'), '# missing fm\n');
    writeFileSync(
      join(repo, memoryDir, 'notes/cell/20261220-120000-new.md'),
      [
        '---',
        'title: New note',
        'summary: Learned a quirk',
        'sources: [src.ts]',
        'paths: [src.ts]',
        'verifiedAt: abc1234',
        '---',
        '# New note',
      ].join('\n'),
    );
    writeFileSync(join(repo, '.cell/memory/report.md'), '- added note\n');

    const kaizenCustom = parseRole(
      [
        '---',
        'id: kaizen',
        'stage: runtime',
        'outputs:',
        '  report:',
        '    file: report.md',
        'guards:',
        '  appendOnly: true',
        '---',
        'body',
      ].join('\n'),
    );

    const makeJob = (changed: string[]): JobContext => {
      const git: Partial<GitPort> = {
        currentBranch: async () => 'genba/test',
        changedPaths: async () => changed,
      };
      return {
        cellId: 'once-1',
        repoRoot: repo,
        assignment: {} as JobAssignment,
        manifest: parseRepoManifest({
          project: 'demo',
          memory: { enabled: true, autoUpdate: true, dir: memoryDir },
        }),
        line: {} as LineDefinition,
        fs: createNodeFs(),
        git: git as GitPort,
      } as JobContext;
    };

    const newNotePath = `${memoryDir}/notes/cell/20261220-120000-new.md`;
    const knowledgePath = `${memoryDir}/knowledge/bad.md`;
    const workspace = {
      path: repo,
      branch: 'genba/test',
      baseBranch: 'main',
      baseSha: 'abc1234',
    };

    const allowed = await guardViolations(makeJob([newNotePath]), {
      role: kaizenCustom,
      workspace,
      stationDir: join(repo, '.cell/memory'),
      permission: 'write',
      startSha: 'abc1234',
      stationId: 'memory',
      existingPaths: new Set([knowledgePath]),
    });
    expect(allowed).toEqual([]);

    const blocked = await guardViolations(makeJob([knowledgePath]), {
      role: kaizenCustom,
      workspace,
      stationDir: join(repo, '.cell/memory'),
      permission: 'write',
      startSha: 'abc1234',
      stationId: 'memory',
      existingPaths: new Set([knowledgePath]),
    });
    expect(blocked).toContain(
      `memory station cannot modify knowledge path "${knowledgePath}"`,
    );
    expect(blocked).toContain(
      `path "${knowledgePath}" cannot be modified or deleted (append-only role "kaizen")`,
    );
  });
});
