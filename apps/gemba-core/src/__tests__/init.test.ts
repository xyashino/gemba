import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGitAdapter, createRunnerCatalog } from '@repo/cell/probes';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import {
  ADDR_FILE,
  CLI_TOKEN_FILE,
  daemonUrlOf,
} from '@repo/line/runtime-paths';
import { hostStateDirOf } from '@repo/line/state-dir';
import { runInit } from '../cli/commands/init.ts';
import type { CliDeps } from '../cli/context.ts';

const tempDirs: string[] = [];

const gitRepo = (): string => {
  const repo = mkdtempSync(join(tmpdir(), 'genba-init-'));
  tempDirs.push(repo);
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('init', '-b', 'main');
  git('config', 'user.name', 'genba test');
  git('config', 'user.email', 'genba-test@example.invalid');
  git('remote', 'add', 'origin', 'git@github.com:org/demo.git');
  return repo;
};

const depsOf = (repo: string, installed: string[], hasHc = false): CliDeps => {
  const baseProcess = createProcessAdapter();
  const processPort = {
    ...baseProcess,
    run: async (
      command: string,
      args: readonly string[],
      cwd: string,
      env?: Readonly<Record<string, string>>,
    ) =>
      command === 'hc'
        ? {
            exitCode: hasHc ? 0 : 127,
            stdout: hasHc ? 'hc 0.1.0\n' : '',
            stderr: hasHc ? '' : 'not found',
          }
        : baseProcess.run(command, args, cwd, env),
  };
  return {
    cwd: repo,
    port: 7072,
    selfCommand: ['genba'],
    buildCommit: null,
    sourceDir: null,
    binaryPath: process.execPath,
    git: createGitAdapter(processPort),
    process: processPort,
    catalog: createRunnerCatalog(async (binary) => installed.includes(binary)),
    forgeOf: () => ({
      checkAuth: async () => true,
      publishPr: async () => {
        throw new Error('not used by init');
      },
      upsertAndonIssue: async () => {
        throw new Error('not used by init');
      },
      listIssues: async () => {
        throw new Error('not used by init');
      },
      getIssue: async () => {
        throw new Error('not used by init');
      },
      createIssue: async () => {
        throw new Error('not used by init');
      },
      closeIssue: async () => {
        throw new Error('not used by init');
      },
      commentIssue: async () => {
        throw new Error('not used by init');
      },
      setIssueLabels: async () => {
        throw new Error('not used by init');
      },
      listPrs: async () => [],
      closePr: async () => {
        throw new Error('not used by init');
      },
      setPrDraft: async () => {
        throw new Error('not used by init');
      },
      getPrStatus: async () => {
        throw new Error('not used by init');
      },
      getPrInfo: async () => {
        throw new Error('not used by init');
      },
      getPrDetails: async () => {
        throw new Error('not used by init');
      },
      mergePr: async () => {
        throw new Error('not used by init');
      },
      getPrChecks: async () => [],
    }),
    out: () => {},
    err: () => {},
  };
};

const initRepo = async (installed: string[], hasHc = false) => {
  const repo = gitRepo();
  await runInit(depsOf(repo, installed, hasHc), { force: false });
  const config = JSON.parse(
    readFileSync(join(repo, '.genba/config.json'), 'utf8'),
  ) as {
    configVersion: number;
    herdr: string;
    mechanic: Record<string, unknown>;
    operators: Record<string, Record<string, unknown>>;
  };
  return {
    repo,
    configVersion: config.configVersion,
    herdr: config.herdr,
    mechanic: config.mechanic,
    operators: config.operators,
  };
};

afterEach(() => {
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('init mechanic and operators', () => {
  it('writes mechanic and repo-wide operators with claude models into the repo config', async () => {
    const { configVersion, mechanic, operators } = await initRepo(['claude']);

    expect(configVersion).toBe(1);
    expect(mechanic).toEqual({
      profile: 'mechanic',
      runner: 'claude',
      model: 'sonnet',
      timeout: '20m',
      permission: 'read',
    });
    expect(Object.keys(operators).sort()).toEqual([
      'builder',
      'consolidator',
      'doctor',
      'kaizen',
      'planner',
      'rebaser',
    ]);
    expect(operators['kaizen']).toEqual({
      profile: 'kaizen',
      runner: 'claude',
      model: 'sonnet',
      timeout: '30m',
      permission: 'write',
    });
  });

  it('drops models for another runner and keeps mechanic and operators out of the lines', async () => {
    const { repo, mechanic, operators } = await initRepo(['codex']);

    expect(mechanic).toMatchObject({ runner: 'codex', permission: 'read' });
    expect(mechanic).not.toHaveProperty('model');
    for (const operator of Object.values(operators)) {
      expect(operator).toMatchObject({ runner: 'codex' });
      expect(operator).not.toHaveProperty('model');
    }
    const standard = readFileSync(
      join(repo, '.genba/lines/standard.yml'),
      'utf8',
    );
    expect(standard).not.toContain('mechanic:');
    expect(standard).not.toContain('operators:');
    const rebase = readFileSync(join(repo, '.genba/lines/rebase.yml'), 'utf8');
    expect(rebase).toContain('to: branch');
  });

  it('always sets herdr to core regardless of hc installation', async () => {
    const withHc = await initRepo(['claude'], true);
    const withoutHc = await initRepo(['claude'], false);

    expect(withHc.herdr).toBe('core');
    expect(withoutHc.herdr).toBe('core');
  });

  it('auto-registers the initialized repo when a host gc server is running', async () => {
    const repo = realpathSync(gitRepo());
    const stateHome = mkdtempSync(join(tmpdir(), 'gc-init-state-'));
    tempDirs.push(stateHome);
    vi.stubEnv('XDG_STATE_HOME', stateHome);
    const stateDir = hostStateDirOf();
    mkdirSync(stateDir, { recursive: true });

    const created: Array<Record<string, unknown>> = [];
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: async (request) => {
        const url = new URL(request.url);
        if (url.pathname === '/api/v1/health') {
          return Response.json({
            code: 200,
            host: 'test-host',
            version: '0.1.0',
            projectsCount: created.length,
            pid: process.pid,
            eventSeq: 0,
            desired: 0,
            crashLoop: false,
            cells: [],
          });
        }
        if (url.pathname === '/api/v1/projects' && request.method === 'GET') {
          return Response.json({ code: 200, items: [] });
        }
        if (url.pathname === '/api/v1/projects' && request.method === 'POST') {
          const body = (await request.json()) as Record<string, unknown>;
          created.push(body);
          return Response.json(
            {
              code: 201,
              project: {
                id: 'proj-init',
                name: body.name,
                adapter: body.adapter,
                rootPath: body.rootPath,
                maxCells: body.maxCells,
                configJson: null,
                createdAt: '2026-12-30T00:00:00.000Z',
                updatedAt: '2026-12-30T00:00:00.000Z',
              },
            },
            { status: 201 },
          );
        }
        return new Response('not found', { status: 404 });
      },
    });
    try {
      writeFileSync(join(stateDir, CLI_TOKEN_FILE), 'tok');
      writeFileSync(join(stateDir, ADDR_FILE), daemonUrlOf(server.port!));

      await runInit(
        { ...depsOf(repo, ['claude']), port: null },
        { force: false },
      );

      expect(created).toHaveLength(1);
      expect(created[0]).toMatchObject({
        adapter: 'git-forge',
        rootPath: repo,
        maxCells: 1,
      });
    } finally {
      await server.stop(true);
    }
  });
});
