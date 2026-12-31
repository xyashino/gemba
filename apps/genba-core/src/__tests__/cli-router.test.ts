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
  it('prints clean v0.2.0 command groups on --help without plumbing or legacy commands', async () => {
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(['--help'], makeDeps(out, err));
    const help = out.join('\n');

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(help).toContain('usage: gc <command>');
    expect(help).toContain('Lifecycle:');
    expect(help).toContain('Orders:');
    expect(help).toContain('PRs:');
    expect(help).toContain('Incidents:');
    expect(help).toContain('Tunnel / Memory:');
    expect(help).toContain('doctor [--test-pr] [--fix] [--dry-run] [--json]');
    expect(help).toContain('order ls|list');
    expect(help).toContain('order show <slug> [--json]');
    expect(help).toContain('order inbox [--json]');
    expect(help).toContain('order create');
    expect(help).toContain('order import [<issue>...] [--json]');
    expect(help).toContain('order run <#issue|issue> [--no-deliver]');
    expect(help).toContain('order cancel <slug>');
    expect(help).toContain(
      'pr list [--base <branch>] [--state open|closed|merged|all] [--project <id>] [--json]',
    );
    expect(help).toContain(
      'pr view <slug|pr-number> [--project <id>] [--json]',
    );
    expect(help).toContain(
      'pr close <slug|pr-number> [--reason <text>] [--project <id>] [--json]',
    );
    expect(help).toContain(
      'pr draft <slug|pr-number> [--ready] [--project <id>] [--json]',
    );
    expect(help).toContain('pr merge <slug> [--project <id>]');
    expect(help).toContain('pr checks [--json]');
    expect(help).toContain('pr sync [--json]');
    expect(help).toContain('pr rebase [slug|pr]');
    expect(help).toContain(
      'incident ls|list [--project <id>] [--all] [--json]',
    );
    expect(help).toContain('incident resolve <id> <resolution>');
    expect(help).toContain('stats [--project <id>] [--json]');
    expect(help).not.toContain('snapshot');
    expect(help).not.toContain('events wait');
    expect(help).not.toContain('watch --once');
    expect(help).not.toContain('endpoint');
    expect(help).not.toContain('operator');
    expect(help).not.toContain('__daemon');
    expect(help).not.toContain('__cell');
    expect(help).not.toContain('__exec');
    expect(help).not.toContain('test pr');
    expect(help).not.toContain('config migrate');
    expect(help).not.toContain('\n  queue ');
    expect(help).not.toContain('\n  checks ');
    expect(help).not.toContain('\n  sync ');
    expect(help).not.toContain('\n  rebase ');
    expect(help).not.toContain('\n  orders ');
  });

  it.each([['--version'], ['-v']])(
    'prints version and short build commit on %s',
    async (flag) => {
      const out: string[] = [];
      const err: string[] = [];

      const code = await runCli(
        [flag],
        makeDeps(out, err, {
          version: '0.2.0',
          buildCommit: 'abcdef1234567890',
        }),
      );

      expect(code).toBe(EXIT.ok);
      expect(out).toEqual(['0.2.0 (abcdef1)']);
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
    ['clean', '--all'],
    ['watch', '--full', '--json'],
    ['watch', '--clear'],
    ['watch', '--once'],
    ['stats', 'extra'],
    ['stats', '--unknown'],
    ['snapshot'],
    ['events', 'wait'],
    ['endpoint'],
    ['queue'],
    ['checks'],
    ['sync'],
    ['rebase'],
    ['orders', 'inbox'],
    ['orders', 'create'],
    ['orders', 'import'],
    ['test', 'pr'],
    ['config', 'migrate'],
    ['order', 'list', '--force'],
    ['order', 'show'],
    ['order', 'some-slug'],
    ['order', 'run'],
    ['order', 'run', '#1', '--once'],
    ['incident'],
    ['pr', 'list', 'extra'],
    ['pr', 'list', '--unknown'],
    ['pr', 'view'],
    ['pr', 'view', 'a', 'b'],
    ['pr', 'close'],
    ['pr', 'close', 'a', 'b'],
    ['pr', 'draft'],
    ['pr', 'draft', 'a', 'b'],
    ['pr', 'merge'],
    ['pr', 'merge', 'a', '--unknown'],
    ['pr', 'rebase', 'a', 'b'],
    ['pr', 'rebase', '--unknown'],
    ['herdr', 'install-mod'],
    ['__endpoint', 'extra'],
    ['__endpoint', '--unknown'],
  ])('rejects invalid or removed command %s %s', async (...argv) => {
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(argv, makeDeps(out, err));

    expect(code).toBe(EXIT.argument);
    expect(err.join('\n')).toContain('usage: gc <command>');
  });

  it.each([
    [
      ['doctor', '--test-pr', '--fix'],
      '--test-pr cannot be combined with --fix',
    ],
    [['doctor', '--dry-run'], '--dry-run requires --fix'],
  ])('refuses conflicting doctor flags %j', async (argv, message) => {
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(argv, makeDeps(out, err));

    expect(code).toBe(EXIT.refused);
    expect(err.join('\n')).toContain(message);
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
