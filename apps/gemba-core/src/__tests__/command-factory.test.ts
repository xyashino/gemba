import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { MANIFEST_PATH } from '@repo/line/runtime-paths';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import type { CliDeps } from '../cli/context.ts';
import {
  CliArgumentError,
  cliCommand,
  createCommandFactory,
  daemonCommand,
  projectCommand,
  repoCommand,
} from '../cli/core/command.ts';
import { runCli } from '../cli/main.ts';
import { EXIT } from '../domain/exit-codes.ts';

const tempDirs: string[] = [];
const servers: Server[] = [];

const makeDeps = (
  out: string[] = [],
  err: string[] = [],
  overrides: Partial<CliDeps> = {},
): CliDeps => ({
  cwd: tmpdir(),
  port: 59_999,
  selfCommand: [],
  version: null,
  buildCommit: null,
  sourceDir: null,
  binaryPath: 'gc',
  git: {} as CliDeps['git'],
  process: createProcessAdapter(),
  catalog: {} as CliDeps['catalog'],
  forgeOf: () => ({}) as ReturnType<CliDeps['forgeOf']>,
  out: (text) => out.push(text),
  err: (text) => err.push(text),
  ...overrides,
});

const startStubDaemon = async (
  projectRoot: string,
): Promise<{ port: number; server: Server }> => {
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/v1/health') {
      res.end(
        JSON.stringify({
          code: 200,
          ok: true,
          host: 'localhost',
          version: '0.1.0',
          projectsCount: 1,
          pid: 1234,
          desired: 1,
          crashLoop: false,
          eventSeq: 1,
          cells: [],
        }),
      );
      return;
    }
    if (req.url === '/api/v1/projects') {
      res.end(
        JSON.stringify({
          code: 200,
          items: [
            {
              id: 'proj-1',
              name: 'demo',
              adapter: 'git-forge',
              rootPath: projectRoot,
              maxCells: 1,
              configJson: null,
              createdAt: '2026-12-31T00:00:00.000Z',
              updatedAt: '2026-12-31T00:00:00.000Z',
            },
          ],
        }),
      );
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not found' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return { port: (server.address() as AddressInfo).port, server };
};

const makeGitRepoWithManifest = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gc-cmd-repo-')));
  tempDirs.push(dir);
  const manifestDir = join(dir, '.genba');
  mkdirSync(manifestDir, { recursive: true });
  writeFileSync(
    join(dir, MANIFEST_PATH),
    JSON.stringify({
      version: 1,
      project: 'demo',
      git: {
        provider: 'github',
        host: 'github.com',
        baseBranch: 'main',
        issues: true,
      },
      runners: [],
      lines: {},
    }),
  );
  const proc = Bun.spawnSync(['git', 'init'], { cwd: dir });
  if (proc.exitCode !== 0) {
    throw new Error('git init failed');
  }
  return dir;
};

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop();
    if (server !== undefined) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('createCommandFactory', () => {
  it('parses flags and positionals with defaults and formats text output', async () => {
    const out: string[] = [];
    const cmd = cliCommand({
      prefix: ['greet'],
      summary: 'greet someone',
      args: z.tuple([z.string().optional()]),
      flags: z.object({
        loud: z.boolean().default(false),
        times: z
          .string()
          .regex(/^\d+$/)
          .transform(Number)
          .pipe(z.number().int().min(1))
          .default(1),
      }),
      json: true,
      handler: ({ args: [who], flags }) => ({
        message: `${who ?? 'world'}:${flags.times}:${flags.loud}`,
      }),
      format: (result) => result.message,
    });

    const code = await cmd.runRaw(makeDeps(out), [
      'alice',
      '--loud',
      '--times',
      '2',
    ]);

    expect(code).toBe(EXIT.ok);
    expect(out).toEqual(['alice:2:true']);
  });

  it('prints json output when --json is passed', async () => {
    const out: string[] = [];
    const cmd = cliCommand({
      prefix: ['item'],
      summary: 'show item',
      json: true,
      handler: () => ({ id: 'a', count: 3 }),
      format: (result) => `${result.id}=${result.count}`,
    });

    const code = await cmd.runRaw(makeDeps(out), ['--json']);

    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(out.join('\n'))).toEqual({ id: 'a', count: 3 });
  });

  it('supports streaming handlers without format and preserves exit code', async () => {
    const out: string[] = [];
    const explicit = cliCommand({
      prefix: ['stream'],
      summary: 'stream output',
      handler: (_input, { deps }) => {
        deps.out('chunk');
        return 7;
      },
    });
    const implicit = cliCommand({
      prefix: ['void'],
      summary: 'void output',
      handler: (_input, { deps }) => {
        deps.out('done');
      },
    });

    expect(await explicit.runRaw(makeDeps(out), [])).toBe(7);
    expect(await implicit.runRaw(makeDeps(out), [])).toBe(EXIT.ok);
    expect(out).toEqual(['chunk', 'done']);
  });

  it('validates args and flags before resolving context', async () => {
    const resolveContext = vi.fn((deps: CliDeps) => ({ deps }));
    const customCommand = createCommandFactory(resolveContext);
    const cmd = customCommand({
      prefix: ['check'],
      summary: 'check validation order',
      args: z.tuple([z.string().min(1)]),
      flags: z.object({ count: z.string().regex(/^\d+$/) }),
      handler: () => 'ok',
      format: (value) => value,
    });

    await expect(cmd.runRaw(makeDeps(), [])).rejects.toBeInstanceOf(
      CliArgumentError,
    );
    await expect(
      cmd.runRaw(makeDeps(), ['a', '--count', 'abc']),
    ).rejects.toBeInstanceOf(CliArgumentError);
    await expect(cmd.runRaw(makeDeps(), ['a', '--unknown'])).rejects.toThrow();
    expect(resolveContext).not.toHaveBeenCalled();
  });

  it('unwraps piped boolean schemas when deriving parseArgs options', async () => {
    const out: string[] = [];
    const cmd = cliCommand({
      prefix: ['bool'],
      summary: 'bool pipe',
      flags: z.object({
        flag: z.boolean().default(false).pipe(z.boolean()),
      }),
      handler: ({ flags }) => String(flags.flag),
      format: (value) => value,
    });

    expect(await cmd.runRaw(makeDeps(out), ['--flag'])).toBe(EXIT.ok);
    expect(out).toEqual(['true']);
  });
});

describe('context presets', () => {
  it('provides daemon and project contexts against a loopback server', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'gc-cmd-proj-')));
    tempDirs.push(root);
    const { port } = await startStubDaemon(root);
    const out: string[] = [];

    const daemonCmd = daemonCommand({
      prefix: ['d'],
      summary: 'daemon check',
      handler: (_input, { health, url }) => `${health.pid}:${url}`,
      format: (value) => value,
    });
    const projectCmd = projectCommand({
      prefix: ['p'],
      summary: 'project check',
      flags: z.object({ project: z.string().optional() }),
      handler: (_input, { project }) => project.id,
      format: (value) => value,
    });

    const deps = makeDeps(out, [], { port });
    expect(await daemonCmd.runRaw(deps, [])).toBe(EXIT.ok);
    expect(await projectCmd.runRaw(deps, ['--project', 'demo'])).toBe(EXIT.ok);
    expect(out).toEqual([`1234:http://127.0.0.1:${port}`, 'proj-1']);
  });

  it('provides repo context with root, manifest, and forge', async () => {
    const root = makeGitRepoWithManifest();
    const out: string[] = [];
    const fakeForge = {} as ReturnType<CliDeps['forgeOf']>;
    const repoCmd = repoCommand({
      prefix: ['r'],
      summary: 'repo check',
      handler: (_input, ctx) =>
        `${ctx.root}:${ctx.manifest.git.baseBranch}:${ctx.forge === fakeForge}`,
      format: (value) => value,
    });

    const code = await repoCmd.runRaw(
      makeDeps(out, [], { cwd: root, forgeOf: () => fakeForge }),
      [],
    );

    expect(code).toBe(EXIT.ok);
    expect(out).toEqual([`${root}:main:true`]);
  });
});

describe('migrated project and cell commands through runCli', () => {
  it.each([
    ['project', 'add', '--adapter', 'bogus'],
    ['project', 'add', '--max-cells', ''],
    ['project', 'add', '--max-cells', 'abc'],
    ['project', 'add', '--max-cells', '1.5'],
    ['project', 'add', '--max-cells', '0'],
    ['project', 'add', 'a', 'b'],
    ['project', 'add', '--unknown'],
    ['project', 'ls', 'extra'],
    ['project', 'rm'],
    ['cell', 'ls', 'extra'],
    ['cell', 'scale'],
    ['cell', 'scale', ''],
    ['cell', 'scale', 'abc'],
    ['cell', 'scale', '1.5'],
    ['cell', 'scale', '33'],
    ['cell', 'scale', '--unknown'],
  ])(
    'fails with EXIT.argument before contacting daemon for %j',
    async (...argv) => {
      const out: string[] = [];
      const err: string[] = [];

      const code = await runCli(argv, makeDeps(out, err, { port: 59_999 }));

      expect(code).toBe(EXIT.argument);
      expect(err.join('\n')).toContain('usage: gc <command>');
    },
  );
});
