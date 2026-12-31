import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGitAdapter, createRunnerCatalog } from '@repo/cell/probes';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import { CliError } from '../cli/context.ts';
import type { CliDeps } from '../cli/context.ts';
import { EXIT } from '../domain/exit-codes.ts';
import * as orderCommands from '../cli/commands/orders.ts';
import { runMemoryConsolidate } from '../standalone/memory-consolidate.ts';

vi.mock('../cli/commands/orders.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof orderCommands>();
  return {
    ...actual,
    submitAndFollowOrder: vi.fn(actual.submitAndFollowOrder),
  };
});

const tempDirs: string[] = [];

const gitExec = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const write = (root: string, path: string, content: string): void => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), content);
};

const makeRepo = (options?: { memoryEnabled?: boolean }): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'genba-consolidate-')));
  tempDirs.push(root);
  gitExec(root, 'init', '-b', 'main');
  gitExec(root, 'config', 'user.name', 'genba test');
  gitExec(root, 'config', 'user.email', 'genba-test@example.invalid');
  write(
    root,
    '.genba/config.json',
    JSON.stringify({
      project: 'demo',
      memory: {
        enabled: options?.memoryEnabled ?? true,
        dir: '.genba/memory',
        autoUpdate: false,
      },
      operators: {
        kaizen: {
          profile: 'kaizen',
          runner: 'claude',
          model: 'sonnet',
          timeout: '30m',
          permission: 'write',
        },
      },
    }),
  );
  write(root, 'src/app.ts', 'export const app = 1;\n');
  gitExec(root, 'add', '--all');
  gitExec(root, 'commit', '-m', 'chore(repo): init');
  return root;
};

const makeDeps = (
  root: string,
  options?: {
    herdrRunning?: boolean;
    out?: string[];
    err?: string[];
    onHcCall?: () => void;
  },
): CliDeps => {
  const baseProcess = createProcessAdapter();
  const out = options?.out ?? [];
  const err = options?.err ?? [];
  return {
    cwd: root,
    port: 1,
    selfCommand: ['genba'],
    buildCommit: null,
    sourceDir: null,
    binaryPath: 'genba',
    git: createGitAdapter(baseProcess),
    process: {
      ...baseProcess,
      run: async (command, args, cwd, env) => {
        if (command === 'hc' && args[0] === 'server') {
          options?.onHcCall?.();
          return options?.herdrRunning
            ? {
                exitCode: 0,
                stdout: JSON.stringify({
                  core: { id: 'core-1', name: 'local' },
                  pid: 1234,
                }),
                stderr: '',
              }
            : { exitCode: 1, stdout: '', stderr: 'not running' };
        }
        return baseProcess.run(command, args, cwd, env);
      },
    },
    catalog: createRunnerCatalog(),
    forgeOf: () => ({}) as ReturnType<CliDeps['forgeOf']>,
    out: (text) => out.push(text),
    err: (text) => err.push(text),
  };
};

afterEach(() => {
  vi.clearAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('genba memory consolidate', () => {
  it('fails when memory is disabled in config', async () => {
    const root = makeRepo({ memoryEnabled: false });
    const deps = makeDeps(root);

    await expect(
      runMemoryConsolidate(deps, { dryRun: true, noPr: false, json: false }),
    ).rejects.toThrow(CliError);
  });

  it('prints up-to-date and exits 0 without calling hc when nothing needs consolidation', async () => {
    const root = makeRepo();
    const sha = gitExec(root, 'rev-parse', '--short=7', 'HEAD');
    write(
      root,
      '.genba/memory/knowledge/index.md',
      `---\ntitle: Index\nsummary: Map\nsources: [src/app.ts]\npaths: [src/app.ts]\nverifiedAt: ${sha}\n---\n# Index\n`,
    );
    gitExec(root, 'add', '--all');
    gitExec(root, 'commit', '-m', 'docs(memory): init index');
    const out: string[] = [];
    const onHcCall = vi.fn();
    const deps = makeDeps(root, { out, onHcCall });

    const code = await runMemoryConsolidate(deps, {
      base: 'main',
      dryRun: false,
      noPr: false,
      json: true,
    });

    expect(code).toBe(EXIT.ok);
    expect(onHcCall).not.toHaveBeenCalled();
    expect(orderCommands.submitAndFollowOrder).not.toHaveBeenCalled();
    const report = JSON.parse(out.join(''));
    expect(report.status).toBe('up-to-date');
    expect(report.plan.needsConsolidation).toBe(false);
  });

  it('reports dry-run summary in human and json modes without spawning hc', async () => {
    const root = makeRepo();
    write(
      root,
      '.genba/memory/notes/core/20261201-010000-tip.md',
      '---\ntitle: Tip\nsummary: Note\nsources: [src/app.ts]\n---\n# Tip\n',
    );
    gitExec(root, 'add', '--all');
    gitExec(root, 'commit', '-m', 'docs(memory): add note');
    const onHcCall = vi.fn();

    const jsonOut: string[] = [];
    const jsonCode = await runMemoryConsolidate(
      makeDeps(root, { out: jsonOut, onHcCall }),
      { base: 'main', dryRun: true, noPr: false, json: true },
    );

    const textOut: string[] = [];
    const textCode = await runMemoryConsolidate(
      makeDeps(root, { out: textOut, onHcCall }),
      { base: 'main', dryRun: true, noPr: false, json: false },
    );

    expect(jsonCode).toBe(EXIT.ok);
    expect(textCode).toBe(EXIT.ok);
    expect(onHcCall).not.toHaveBeenCalled();
    const report = JSON.parse(jsonOut.join(''));
    expect(report).toMatchObject({
      dryRun: true,
      status: 'would-consolidate',
    });
    expect(report.plan.unconsolidatedNotes).toEqual([
      '.genba/memory/notes/core/20261201-010000-tip.md',
    ]);
    expect(textOut.join('\n')).toContain('would-consolidate');
    expect(textOut.join('\n')).toContain('20261201-010000-tip.md');
  });

  it('fails fast with hc server start guidance when herdr-core is stopped', async () => {
    const root = makeRepo();
    write(
      root,
      '.genba/memory/notes/core/20261201-010000-tip.md',
      '---\ntitle: Tip\nsummary: Note\nsources: [src/app.ts]\n---\n# Tip\n',
    );
    gitExec(root, 'add', '--all');
    gitExec(root, 'commit', '-m', 'docs(memory): add note');
    const err: string[] = [];

    const code = await runMemoryConsolidate(
      makeDeps(root, { herdrRunning: false, err }),
      { base: 'main', dryRun: false, noPr: false, json: false },
    );

    expect(code).toBe(EXIT.refused);
    expect(err.join('\n')).toContain('hc server start');
    expect(orderCommands.submitAndFollowOrder).not.toHaveBeenCalled();
  });

  it('passes deliver false, skipOrderRemoval, and skipMemoryAutoUpdate for --no-pr', async () => {
    const root = makeRepo();
    write(
      root,
      '.genba/memory/notes/core/20261201-010000-tip.md',
      '---\ntitle: Tip\nsummary: Note\nsources: [src/app.ts]\n---\n# Tip\n',
    );
    gitExec(root, 'add', '--all');
    gitExec(root, 'commit', '-m', 'docs(memory): add note');
    vi.mocked(orderCommands.submitAndFollowOrder).mockResolvedValueOnce(
      EXIT.ok,
    );

    const code = await runMemoryConsolidate(
      makeDeps(root, { herdrRunning: true }),
      { base: 'main', dryRun: false, noPr: true, json: false },
    );

    expect(code).toBe(EXIT.ok);
    expect(orderCommands.submitAndFollowOrder).toHaveBeenCalledTimes(1);
    const [, order, opts] = vi.mocked(orderCommands.submitAndFollowOrder).mock
      .calls[0]!;
    expect(order.slug).toMatch(/^consolidate-memory-\d{8}-\d{6}$/);
    expect(order.type).toBe('docs');
    expect(order.line).toBe('memory-consolidate');
    expect(order.body).toContain('20261201-010000-tip.md');
    expect(opts).toMatchObject({
      deliver: false,
      baseRef: 'main',
      skipOrderRemoval: true,
      skipMemoryAutoUpdate: true,
    });
    expect(opts?.fallbackLine?.name).toBe('memory-consolidate');
    expect(opts?.fallbackLine?.text).toContain('consolidator');
  });

  it('passes manifest baseBranch instead of origin/ baseRef to submitAndFollowOrder', async () => {
    const root = makeRepo();
    write(
      root,
      '.genba/memory/notes/core/20261201-010000-tip.md',
      '---\ntitle: Tip\nsummary: Note\nsources: [src/app.ts]\n---\n# Tip\n',
    );
    gitExec(root, 'add', '--all');
    gitExec(root, 'commit', '-m', 'docs(memory): add note');
    const deps = makeDeps(root, { herdrRunning: true });
    deps.git = {
      ...deps.git,
      baseRef: async (_cwd, baseBranch) => `origin/${baseBranch}`,
    };
    vi.mocked(orderCommands.submitAndFollowOrder).mockResolvedValueOnce(
      EXIT.ok,
    );

    const code = await runMemoryConsolidate(deps, {
      dryRun: false,
      noPr: false,
      json: false,
    });

    expect(code).toBe(EXIT.ok);
    const [, order, opts] = vi.mocked(orderCommands.submitAndFollowOrder).mock
      .calls[0]!;
    expect(order.body).toContain('`origin/main`');
    expect(opts).toMatchObject({
      deliver: true,
      baseRef: 'main',
    });
  });
});
