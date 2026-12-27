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
import { createNodeFs } from '@repo/host/fs/node-fs';
import type { ProcessPort } from '@repo/host/ports/process.port';
import { createProcessAdapter } from '@repo/host/process/spawn';
import type { CliDeps } from '../cli/context.ts';
import { EXIT } from '../domain/exit-codes.ts';
import * as standaloneMain from '../standalone/main.ts';
import { runMemoryConsolidate } from '../standalone/memory-consolidate.ts';

vi.mock('../standalone/main.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof standaloneMain>();
  return {
    ...actual,
    runOrderOnce: vi.fn(actual.runOrderOnce),
  };
});

const tempDirs: string[] = [];

const gitExec = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

const write = (root: string, path: string, content: string): void => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), content);
};

const makeRepo = (options?: {
  memoryEnabled?: boolean;
  withLine?: boolean;
}): { root: string; firstSha: string } => {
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
      defaults: { line: 'standard' },
    }),
  );
  write(root, 'src/app.ts', 'export const v = 1;\n');
  gitExec(root, 'add', '--all');
  gitExec(root, 'commit', '-m', 'chore(repo): init');
  const firstSha = gitExec(root, 'rev-parse', '--short=7', 'HEAD');
  if (options?.withLine) {
    write(
      root,
      '.genba/lines/memory-consolidate.yml',
      [
        'name: memory-consolidate',
        'description: Custom consolidate line',
        'stations:',
        '  - id: consolidate',
        '    kind: operator',
        '    operator: consolidator',
        'deliver:',
        '  commit: consolidate.commit',
        '  report: consolidate.report',
        '  to: new-pr',
        '  requireAdr: false',
      ].join('\n'),
    );
  }
  return { root, firstSha };
};

const makeDeps = (
  root: string,
  outputs: string[],
  hcRunning = true,
): { deps: CliDeps; hcCalls: string[][] } => {
  const realProcess = createProcessAdapter();
  const hcCalls: string[][] = [];
  const wrappedProcess: ProcessPort = {
    ...realProcess,
    run: async (command, args, cwd) => {
      if (command === 'hc') {
        hcCalls.push([...args]);
        return hcRunning
          ? {
              exitCode: 0,
              stdout: JSON.stringify({
                core: { id: 'core-1' },
                pid: 123,
                keeps_running_after_logout: true,
              }),
              stderr: '',
            }
          : { exitCode: 1, stdout: '', stderr: 'not running' };
      }
      return realProcess.run(command, args, cwd);
    },
  };
  const deps: CliDeps = {
    cwd: root,
    port: 1,
    selfCommand: ['genba'],
    version: '0.1.0',
    buildCommit: null,
    sourceDir: null,
    binaryPath: process.execPath,
    fs: createNodeFs(),
    readTextIfPresent: (path) => {
      try {
        return execFileSync('cat', [path], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        });
      } catch {
        return undefined;
      }
    },
    git: createGitAdapter(wrappedProcess),
    process: wrappedProcess,
    catalog: createRunnerCatalog(),
    forgeOf: () => ({}) as ReturnType<CliDeps['forgeOf']>,
    out: (text) => outputs.push(text),
    err: () => undefined,
  };
  return { deps, hcCalls };
};

afterEach(() => {
  vi.clearAllMocks();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('genba memory consolidate', () => {
  it('fails when memory is disabled in config', async () => {
    const { root } = makeRepo({ memoryEnabled: false });
    const outputs: string[] = [];
    const { deps, hcCalls } = makeDeps(root, outputs);

    await expect(
      runMemoryConsolidate(deps, { dryRun: true, noPr: false, json: false }),
    ).rejects.toThrow('memory is disabled');
    expect(hcCalls).toHaveLength(0);
  });

  it('reports up-to-date and exits 0 without calling hc when nothing needs consolidation', async () => {
    const { root, firstSha } = makeRepo();
    write(
      root,
      '.genba/memory/knowledge/app.md',
      `---\ntitle: App\nsummary: Main app\nsources: [src/app.ts]\npaths: [src/app.ts]\nverifiedAt: ${firstSha}\n---\n# App\n`,
    );
    gitExec(root, 'add', '--all');
    gitExec(root, 'commit', '-m', 'docs(memory): verify app');

    const outputs: string[] = [];
    const { deps, hcCalls } = makeDeps(root, outputs, false);
    const code = await runMemoryConsolidate(deps, {
      base: 'HEAD',
      dryRun: false,
      noPr: false,
      json: true,
    });

    expect(code).toBe(EXIT.ok);
    expect(hcCalls).toHaveLength(0);
    expect(JSON.parse(outputs[0] ?? '{}')).toMatchObject({
      dryRun: false,
      status: 'up-to-date',
      plan: { needsConsolidation: false },
    });
  });

  it('lists stale knowledge and unconsolidated notes in --dry-run without calling hc', async () => {
    const { root, firstSha } = makeRepo();
    write(root, 'src/app.ts', 'export const v = 2;\n');
    write(
      root,
      '.genba/memory/knowledge/app.md',
      `---\ntitle: App\nsummary: Main app\nsources: [src/app.ts]\npaths: [src/app.ts]\nverifiedAt: ${firstSha}\n---\n# App\n`,
    );
    write(
      root,
      '.genba/memory/notes/core/20261227-100000-tip.md',
      '---\ntitle: Tip\nsummary: Useful tip\nsources: [src/app.ts]\npaths: [src/app.ts]\n---\n# Tip\n',
    );
    gitExec(root, 'add', '--all');
    gitExec(root, 'commit', '-m', 'feat: update app and note');

    const jsonOutputs: string[] = [];
    const { deps: jsonDeps, hcCalls: jsonHcCalls } = makeDeps(
      root,
      jsonOutputs,
      false,
    );
    const jsonCode = await runMemoryConsolidate(jsonDeps, {
      base: 'HEAD',
      dryRun: true,
      noPr: false,
      json: true,
    });

    expect(jsonCode).toBe(EXIT.ok);
    expect(jsonHcCalls).toHaveLength(0);
    expect(JSON.parse(jsonOutputs[0] ?? '{}')).toMatchObject({
      dryRun: true,
      status: 'would-consolidate',
      plan: {
        needsConsolidation: true,
        staleKnowledge: [
          {
            path: '.genba/memory/knowledge/app.md',
            verifiedAt: firstSha,
            reason: 'paths-changed',
          },
        ],
        unconsolidatedNotes: [
          '.genba/memory/notes/core/20261227-100000-tip.md',
        ],
      },
    });

    const textOutputs: string[] = [];
    const { deps: textDeps, hcCalls: textHcCalls } = makeDeps(
      root,
      textOutputs,
      false,
    );
    const textCode = await runMemoryConsolidate(textDeps, {
      base: 'HEAD',
      dryRun: true,
      noPr: false,
      json: false,
    });

    expect(textCode).toBe(EXIT.ok);
    expect(textHcCalls).toHaveLength(0);
    expect(textOutputs[0]).toContain('status: would-consolidate');
    expect(textOutputs[0]).toContain('.genba/memory/knowledge/app.md');
  });

  it('fails fast with hc server start guidance when consolidation is needed and hc is stopped', async () => {
    const { root } = makeRepo();
    write(
      root,
      '.genba/memory/knowledge/app.md',
      '---\ntitle: App\nsummary: Main app\nsources: [src/app.ts]\n---\n# App\n',
    );
    gitExec(root, 'add', '--all');
    gitExec(root, 'commit', '-m', 'docs(memory): add app');

    const outputs: string[] = [];
    const { deps, hcCalls } = makeDeps(root, outputs, false);

    await expect(
      runMemoryConsolidate(deps, {
        base: 'HEAD',
        dryRun: false,
        noPr: false,
        json: false,
      }),
    ).rejects.toThrow('hc server start');
    expect(hcCalls).toHaveLength(1);
    expect(standaloneMain.runOrderOnce).not.toHaveBeenCalled();
  });

  it('runs consolidator locally with skipOrderRemoval and skipMemoryAutoUpdate on --no-pr', async () => {
    const { root } = makeRepo();
    write(
      root,
      '.genba/memory/knowledge/app.md',
      '---\ntitle: App\nsummary: Main app\nsources: [src/app.ts]\n---\n# App\n',
    );
    gitExec(root, 'add', '--all');
    gitExec(root, 'commit', '-m', 'docs(memory): add app');

    const runOrderOnceMock = vi
      .mocked(standaloneMain.runOrderOnce)
      .mockResolvedValueOnce(EXIT.ok);
    const outputs: string[] = [];
    const { deps, hcCalls } = makeDeps(root, outputs, true);

    const code = await runMemoryConsolidate(deps, {
      base: 'HEAD',
      dryRun: false,
      noPr: true,
      json: false,
    });

    expect(code).toBe(EXIT.ok);
    expect(hcCalls).toHaveLength(1);
    expect(runOrderOnceMock).toHaveBeenCalledTimes(1);
    const [, order, options] = runOrderOnceMock.mock.calls[0]!;
    expect(order.slug).toMatch(/^consolidate-memory-\d{8}-\d{6}$/);
    expect(order.type).toBe('docs');
    expect(order.line).toBe('memory-consolidate');
    expect(options).toMatchObject({
      deliver: false,
      baseRef: 'HEAD',
      skipOrderRemoval: true,
      skipMemoryAutoUpdate: true,
    });
    expect(options?.fallbackLine?.name).toBe('memory-consolidate');
  });
});
