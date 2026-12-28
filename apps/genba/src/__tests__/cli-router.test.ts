import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CliDeps } from '../cli/context.ts';
import { runCli } from '../cli/main.ts';
import { timelineReader } from '../cli/services/timeline-reader.ts';
import { EXIT } from '../domain/exit-codes.ts';

const tempDirs: string[] = [];

const makeDeps = (
  out: string[] = [],
  err: string[] = [],
  overrides: Partial<CliDeps> = {},
): CliDeps => ({
  cwd: '/tmp',
  port: 7072,
  selfCommand: [],
  version: null,
  buildCommit: null,
  sourceDir: null,
  binaryPath: 'genba',
  git: {} as CliDeps['git'],
  process: {} as CliDeps['process'],
  catalog: {} as CliDeps['catalog'],
  forgeOf: () => {
    throw new Error('unused');
  },
  out: (text) => out.push(text),
  err: (text) => err.push(text),
  ...overrides,
});

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('cli router', () => {
  it('prints usage through deps.out on --help', async () => {
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(['--help'], makeDeps(out, err));

    expect(code).toBe(EXIT.ok);
    expect(out.join('\n')).toContain('usage: genba <command>');
    expect(out.join('\n')).toContain('rebase [slug|pr]');
    expect(out.join('\n')).toContain('pr view <slug> [--json]');
    expect(out.join('\n')).toContain('pr merge <slug>');
    expect(out.join('\n')).toContain('queue [--since <iso|duration>]');
    expect(out.join('\n')).toContain('stats [--json]');
    expect(out.join('\n')).toContain('snapshot [--since-seq <n>]');
    expect(out.join('\n')).toContain('endpoint [--json]');
    expect(out.join('\n')).toContain('events wait [--since <n>]');
    expect(err).toEqual([]);
  });

  it.each([['--version'], ['-v']])(
    'prints version and short build commit on %s',
    async (flag) => {
      const out: string[] = [];
      const err: string[] = [];

      const code = await runCli(
        [flag],
        makeDeps(out, err, {
          version: '0.1.0',
          buildCommit: 'abcdef1234567890',
        }),
      );

      expect(code).toBe(EXIT.ok);
      expect(out).toEqual(['0.1.0 (abcdef1)']);
      expect(err).toEqual([]);
    },
  );

  it('prints dev when version is unset in source mode', async () => {
    const out: string[] = [];

    const code = await runCli(['--version'], makeDeps(out));

    expect(code).toBe(EXIT.ok);
    expect(out).toEqual(['dev']);
  });

  it.each([
    ['stop', '--json'],
    ['queue', '--force'],
    ['clean', '--all'],
    ['watch', '--full', '--json'],
    ['watch', '--clear'],
    ['rebase', 'a', 'b'],
    ['rebase', '--unknown'],
    ['stats', 'extra'],
    ['stats', '--unknown'],
    ['snapshot', 'extra'],
    ['snapshot', '--unknown'],
    ['endpoint', 'extra'],
    ['endpoint', '--unknown'],
    ['events', 'wait', 'extra'],
    ['events', 'wait', '--unknown'],
    ['config', 'migrate', 'extra'],
    ['config', 'migrate', '--unknown'],
    ['herdr', 'install-mod', 'extra'],
    ['herdr', 'install-mod', '--unknown'],
    ['pr', 'view'],
    ['pr', 'view', 'a', 'b'],
    ['pr', 'merge'],
    ['pr', 'merge', 'a', '--unknown'],
  ])('rejects invalid flag combination %s %s', async (...argv) => {
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(argv, makeDeps(out, err));

    expect(code).toBe(EXIT.argument);
    expect(err.join('\n')).toContain('usage: genba <command>');
  });
});

describe('timelineReader', () => {
  it('returns empty array when cells directory does not exist', async () => {
    const root = mkdtempSync(join(tmpdir(), 'genba-timeline-missing-'));
    tempDirs.push(root);
    const read = timelineReader(root, {});

    await expect(read()).resolves.toEqual([]);
  });
});
