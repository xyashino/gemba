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
import type { Project } from '@repo/contracts/projects.contract';
import { ApiError } from '@repo/factory-client/errors';
import { createGitAdapter } from '@repo/cell/probes';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cellListCommand, cellScaleCommand } from '../cli/commands/cells.ts';
import { runImport, runRun } from '../cli/commands/orders.ts';
import {
  projectAddCommand,
  projectListCommand,
  projectRmCommand,
} from '../cli/commands/projects.ts';
import {
  runServerStart,
  runServerStatus,
  runServerStop,
} from '../cli/commands/server.ts';
import type { CliDeps } from '../cli/context.ts';
import { CliError } from '../cli/context.ts';
import { EXIT } from '../domain/exit-codes.ts';

const projectFixture: Project = {
  id: 'proj-alpha',
  name: 'alpha',
  adapter: 'git-forge',
  rootPath: '/tmp/alpha',
  maxCells: 2,
  configJson: null,
  createdAt: '2026-12-30T00:00:00.000Z',
  updatedAt: '2026-12-30T00:00:00.000Z',
};

const state = vi.hoisted(() => ({
  running: true,
  desired: 1,
  projects: [] as Project[],
  cells: [] as Array<{
    cellId: string;
    state: string;
    pid: number;
    jobId: string | null;
    startedAt: string;
  }>,
  calls: [] as Array<{ op: string; args: unknown }>,
  ensurePort: undefined as number | undefined,
  aliveAfterShutdown: false,
}));

vi.mock('../cli/daemon-link.ts', () => {
  const api = {
    shutdown: async () => {
      state.calls.push({ op: 'shutdown', args: null });
      return { code: 200 };
    },
    cells: {
      scale: async (body: { count: number; force?: boolean }) => {
        state.calls.push({ op: 'cells.scale', args: body });
        state.desired = body.count;
        return { code: 200, desired: body.count };
      },
    },
    projects: {
      create: async (body: {
        name: string;
        adapter: 'git-forge' | 'dir';
        rootPath: string;
        maxCells: number;
        configJson?: Record<string, unknown> | null;
      }) => {
        state.calls.push({ op: 'projects.create', args: body });
        if (state.projects.some((item) => item.rootPath === body.rootPath)) {
          throw new ApiError(
            409,
            'conflict',
            `project rootPath "${body.rootPath}" already exists`,
          );
        }
        const project: Project = {
          id: `proj-${body.name}`,
          name: body.name,
          adapter: body.adapter,
          rootPath: body.rootPath,
          maxCells: body.maxCells,
          configJson: body.configJson ?? null,
          createdAt: '2026-12-30T00:00:00.000Z',
          updatedAt: '2026-12-30T00:00:00.000Z',
        };
        state.projects.push(project);
        return { code: 201, project };
      },
      update: async (
        id: string,
        body: { configJson?: Record<string, unknown> | null },
      ) => {
        state.calls.push({ op: 'projects.update', args: { id, body } });
        const index = state.projects.findIndex((item) => item.id === id);
        if (index === -1) {
          throw new ApiError(404, 'not_found', `project ${id} missing`);
        }
        const existing = state.projects[index]!;
        const updated: Project = {
          ...existing,
          configJson:
            body.configJson === undefined
              ? existing.configJson
              : body.configJson,
          updatedAt: '2026-12-30T01:00:00.000Z',
        };
        state.projects[index] = updated;
        return { code: 200, project: updated };
      },
      list: async () => {
        state.calls.push({ op: 'projects.list', args: null });
        return { code: 200, items: state.projects };
      },
      delete: async (id: string, query?: { force?: boolean }) => {
        state.calls.push({ op: 'projects.delete', args: { id, query } });
        return { code: 200, deleted: true };
      },
    },
    orders: {
      list: async (query?: Record<string, unknown>) => {
        state.calls.push({ op: 'orders.list', args: query });
        return { code: 200, items: [], nextCursor: null };
      },
      import: async (body: Record<string, unknown>) => {
        state.calls.push({ op: 'orders.import', args: body });
        return {
          code: 200,
          imported: Array.isArray(body.orders) ? body.orders.length : 0,
          updated: 0,
          cancelled: 0,
          skipped: 0,
        };
      },
      get: async (slug: string) => {
        state.calls.push({ op: 'orders.get', args: slug });
        return {
          code: 200,
          order: {
            id: `id-${slug}`,
            projectId: 'proj-alpha',
            slug,
            title: slug,
            body: 'body',
            line: 'standard',
            type: null,
            priority: 'medium',
            status: 'delivered',
            parentSlug: null,
            planId: null,
            issueNumber: 12,
            issueUrl: 'https://example.invalid/issues/12',
            prUrl: 'https://example.invalid/pr/1',
            prNumber: 1,
            prOutcome: null,
            createdAt: '2026-12-30T00:00:00.000Z',
            updatedAt: '2026-12-30T00:00:00.000Z',
            startedAt: null,
            deliveredAt: null,
            mergedAt: null,
            runOptions: null,
          },
          waitingOn: null,
          steps: [],
          jobs: [],
        };
      },
    },
  };
  const link = () => ({
    api,
    url: 'http://127.0.0.1:7072',
    health: {
      code: 200,
      host: 'vps-1',
      version: '0.1.0',
      projectsCount: state.projects.length,
      pid: 4242,
      eventSeq: 7,
      desired: state.desired,
      crashLoop: false,
      cells: state.cells,
    },
  });
  return {
    findDaemon: async () => (state.running ? link() : null),
    requireDaemon: async () => {
      if (!state.running) {
        throw new Error('no gc server is running: run `gc server start`');
      }
      return link();
    },
    ensureDaemon: async (_deps: CliDeps, opts?: { port?: number }) => {
      state.ensurePort = opts?.port;
      state.running = true;
      return link();
    },
    resolveProjectOf: async () => projectFixture,
  };
});

const tempDirs: string[] = [];

const makeRepo = (): string => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'gc-host-cmd-')));
  tempDirs.push(repo);
  execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'pipe' });
  mkdirSync(join(repo, '.genba'), { recursive: true });
  writeFileSync(
    join(repo, '.genba/config.json'),
    JSON.stringify({
      configVersion: 1,
      project: 'alpha',
      rules: './.agents/rules',
      skills: './.agents/skills',
      memory: { enabled: true, dir: '.genba/memory', autoUpdate: false },
      herdr: 'core',
      git: { provider: 'github', baseBranch: 'main' },
      orders: { label: 'genba:order', pollIntervalSeconds: 0 },
      defaults: { line: 'standard' },
    }),
  );
  return repo;
};

const depsOf = (
  cwd: string,
  out: string[],
  overrides: Partial<CliDeps> = {},
): CliDeps => {
  const processes = createProcessAdapter();
  return {
    cwd,
    port: null,
    selfCommand: ['gc'],
    version: '1.0.0',
    buildCommit: null,
    sourceDir: null,
    binaryPath: 'gc',
    git: createGitAdapter(processes),
    process: {
      ...processes,
      isAlive: () => state.aliveAfterShutdown,
    },
    catalog: {} as CliDeps['catalog'],
    forgeOf: () => ({
      checkAuth: async () => true,
      publishPr: async () => {
        throw new Error('unused');
      },
      upsertAndonIssue: async () => {
        throw new Error('unused');
      },
      listIssues: async () => [
        {
          number: 12,
          title: 'Add health check',
          url: 'https://example.invalid/issues/12',
          body: '---\nslug: add-health-check\nline: standard\npriority: high\nstatus: queued\n---\n\nDetails',
          state: 'open' as const,
          labels: ['genba:order'],
          updatedAt: '2026-12-30T00:00:00.000Z',
        },
      ],
      getIssue: async () => ({
        number: 12,
        title: 'Add health check',
        url: 'https://example.invalid/issues/12',
        body: '---\nslug: add-health-check\nline: standard\npriority: high\nstatus: queued\n---\n\nDetails',
        state: 'open' as const,
        labels: ['genba:order'],
        updatedAt: '2026-12-30T00:00:00.000Z',
      }),
      createIssue: async () => {
        throw new Error('unused');
      },
      closeIssue: async () => {
        throw new Error('unused');
      },
      commentIssue: async () => {
        throw new Error('unused');
      },
      setIssueLabels: async () => {
        throw new Error('unused');
      },
      listPrs: async () => [],
      closePr: async () => {
        throw new Error('unused');
      },
      setPrDraft: async () => {
        throw new Error('unused');
      },
      getPrStatus: async () => {
        throw new Error('unused');
      },
      getPrInfo: async () => {
        throw new Error('unused');
      },
      getPrDetails: async () => {
        throw new Error('unused');
      },
      mergePr: async () => {
        throw new Error('unused');
      },
      getPrChecks: async () => [],
    }),
    out: (text) => out.push(text),
    err: () => {},
    ...overrides,
  };
};

afterEach(() => {
  state.running = true;
  state.desired = 1;
  state.projects = [];
  state.cells = [];
  state.calls = [];
  state.ensurePort = undefined;
  state.aliveAfterShutdown = false;
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('gc server commands', () => {
  it('starts the host server on requested port and scales requested cells', async () => {
    const out: string[] = [];

    const code = await runServerStart(depsOf(tmpdir(), out), {
      port: '8123',
      cells: '3',
    });

    expect(code).toBe(EXIT.ok);
    expect(state.ensurePort).toBe(8123);
    expect(state.calls).toContainEqual({
      op: 'cells.scale',
      args: { count: 3 },
    });
    expect(out.join('\n')).toContain('with 3 cell(s)');
  });

  it('rejects invalid port or cell counts on server start', async () => {
    await expect(
      runServerStart(depsOf(tmpdir(), []), { port: '0' }),
    ).rejects.toBeInstanceOf(CliError);
    await expect(
      runServerStart(depsOf(tmpdir(), []), { cells: '99' }),
    ).rejects.toBeInstanceOf(CliError);
  });

  it('reports stopped and running host server status in json and text', async () => {
    state.running = false;
    const stoppedOut: string[] = [];
    expect(
      await runServerStatus(depsOf(tmpdir(), stoppedOut), { json: true }),
    ).toBe(EXIT.ok);
    expect(JSON.parse(stoppedOut.join('\n'))).toEqual({ status: 'stopped' });

    state.running = true;
    state.projects = [projectFixture];
    const runningOut: string[] = [];
    expect(
      await runServerStatus(depsOf(tmpdir(), runningOut), { json: true }),
    ).toBe(EXIT.ok);
    expect(JSON.parse(runningOut.join('\n'))).toMatchObject({
      status: 'running',
      host: 'vps-1',
      pid: 4242,
      projectsCount: 1,
    });
  });

  it('stops a running server and handles already-stopped cleanly', async () => {
    state.running = false;
    const stoppedOut: string[] = [];
    expect(await runServerStop(depsOf(tmpdir(), stoppedOut))).toBe(EXIT.ok);
    expect(stoppedOut.join('\n')).toContain('no gc server is running');

    state.running = true;
    const out: string[] = [];
    expect(await runServerStop(depsOf(tmpdir(), out))).toBe(EXIT.ok);
    expect(state.calls).toContainEqual({ op: 'shutdown', args: null });
    expect(out.join('\n')).toContain('gc server stopped');
  });
});

describe('gc project commands', () => {
  it('adds, lists, and removes projects', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gc-proj-')));
    tempDirs.push(dir);
    const out: string[] = [];

    expect(
      await projectAddCommand.runRaw(depsOf(tmpdir(), out), [
        dir,
        '--adapter',
        'dir',
        '--name',
        'docs',
        '--max-cells',
        '2',
        '--json',
      ]),
    ).toBe(EXIT.ok);
    expect(JSON.parse(out.join('\n'))).toMatchObject({
      name: 'docs',
      adapter: 'dir',
      rootPath: dir,
      maxCells: 2,
    });

    const listOut: string[] = [];
    expect(
      await projectListCommand.runRaw(depsOf(tmpdir(), listOut), ['--json']),
    ).toBe(EXIT.ok);
    expect(JSON.parse(listOut.join('\n'))).toHaveLength(1);

    const rmOut: string[] = [];
    expect(
      await projectRmCommand.runRaw(depsOf(tmpdir(), rmOut), [
        'proj-docs',
        '--force',
        '--json',
      ]),
    ).toBe(EXIT.ok);
    expect(state.calls).toContainEqual({
      op: 'projects.delete',
      args: { id: 'proj-docs', query: { force: true } },
    });
  });

  it('rejects invalid adapter, max-cells, or missing path', async () => {
    await expect(
      projectAddCommand.runRaw(depsOf(tmpdir(), []), ['--adapter', 'bogus']),
    ).rejects.toBeInstanceOf(CliError);
    await expect(
      projectAddCommand.runRaw(depsOf(tmpdir(), []), [
        tmpdir(),
        '--max-cells',
        '0',
      ]),
    ).rejects.toBeInstanceOf(CliError);
    await expect(
      projectAddCommand.runRaw(depsOf(tmpdir(), []), [
        join(tmpdir(), 'does-not-exist-xyz'),
      ]),
    ).rejects.toBeInstanceOf(CliError);
  });

  it('auto-detects origin remoteUrl when adding a git-forge project', async () => {
    const repo = makeRepo();
    execFileSync(
      'git',
      ['remote', 'add', 'origin', 'git@github.com:org/genba.git'],
      { cwd: repo, stdio: 'pipe' },
    );
    const out: string[] = [];

    const code = await projectAddCommand.runRaw(depsOf(tmpdir(), out), [
      repo,
      '--adapter',
      'git-forge',
      '--name',
      'genba',
      '--json',
    ]);

    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(out.join('\n'))).toMatchObject({
      name: 'genba',
      configJson: { remoteUrl: 'git@github.com:org/genba.git' },
    });
  });

  it('skips git remote detection for dir adapter projects', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gc-dir-')));
    tempDirs.push(dir);
    const out: string[] = [];
    const remoteUrl = vi.fn(async () => 'https://github.com/org/should-skip');
    const processes = createProcessAdapter();
    const git = { ...createGitAdapter(processes), remoteUrl };

    const code = await projectAddCommand.runRaw(
      depsOf(tmpdir(), out, { git }),
      [dir, '--adapter', 'dir', '--name', 'notes', '--json'],
    );

    expect(code).toBe(EXIT.ok);
    expect(remoteUrl).not.toHaveBeenCalled();
    expect(JSON.parse(out.join('\n')).configJson).toBeNull();
  });

  it('registers git-forge project normally when origin remote is missing', async () => {
    const repo = makeRepo();
    const out: string[] = [];

    const code = await projectAddCommand.runRaw(depsOf(tmpdir(), out), [
      repo,
      '--adapter',
      'git-forge',
      '--name',
      'no-remote',
      '--json',
    ]);

    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(out.join('\n')).configJson).toBeNull();
  });

  it('backfills missing remoteUrl on server start and skips placeholder and failing paths', async () => {
    const repo = makeRepo();
    execFileSync(
      'git',
      ['remote', 'add', 'origin', 'https://github.com/org/backfilled.git'],
      { cwd: repo, stdio: 'pipe' },
    );
    state.projects = [
      {
        id: 'default',
        name: 'default',
        adapter: 'git-forge',
        rootPath: '__default__',
        maxCells: 1,
        configJson: null,
        createdAt: '2026-12-30T00:00:00.000Z',
        updatedAt: '2026-12-30T00:00:00.000Z',
      },
      {
        id: 'proj-missing-path',
        name: 'gone',
        adapter: 'git-forge',
        rootPath: join(tmpdir(), 'missing-repo-xyz'),
        maxCells: 1,
        configJson: null,
        createdAt: '2026-12-30T00:00:00.000Z',
        updatedAt: '2026-12-30T00:00:00.000Z',
      },
      {
        id: 'proj-backfill',
        name: 'backfilled',
        adapter: 'git-forge',
        rootPath: repo,
        maxCells: 1,
        configJson: { keep: 'value' },
        createdAt: '2026-12-30T00:00:00.000Z',
        updatedAt: '2026-12-30T00:00:00.000Z',
      },
    ];
    const out: string[] = [];

    const code = await runServerStart(depsOf(tmpdir(), out));

    expect(code).toBe(EXIT.ok);
    const updated = state.projects.find((item) => item.id === 'proj-backfill');
    expect(updated?.configJson).toEqual({
      keep: 'value',
      remoteUrl: 'https://github.com/org/backfilled.git',
    });
    expect(
      state.calls.filter((call) => call.op === 'projects.update'),
    ).toHaveLength(1);
  });

  it('backfills existing git-forge project when gc project add re-runs on the same path', async () => {
    const repo = makeRepo();
    execFileSync(
      'git',
      ['remote', 'add', 'origin', 'https://github.com/org/readded.git'],
      { cwd: repo, stdio: 'pipe' },
    );
    state.projects = [
      {
        id: 'proj-existing',
        name: 'readded',
        adapter: 'git-forge',
        rootPath: repo,
        maxCells: 1,
        configJson: { team: 'core' },
        createdAt: '2026-12-30T00:00:00.000Z',
        updatedAt: '2026-12-30T00:00:00.000Z',
      },
    ];
    const out: string[] = [];

    const code = await projectAddCommand.runRaw(depsOf(tmpdir(), out), [
      repo,
      '--adapter',
      'git-forge',
      '--name',
      'readded',
      '--json',
    ]);

    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(out.join('\n'))).toMatchObject({
      id: 'proj-existing',
      configJson: {
        team: 'core',
        remoteUrl: 'https://github.com/org/readded.git',
      },
    });
  });

  it('backfills missing remoteUrl on gc project ls', async () => {
    const repo = makeRepo();
    execFileSync(
      'git',
      ['remote', 'add', 'origin', 'https://github.com/org/listed.git'],
      { cwd: repo, stdio: 'pipe' },
    );
    state.projects = [
      {
        id: 'proj-listed',
        name: 'listed',
        adapter: 'git-forge',
        rootPath: repo,
        maxCells: 1,
        configJson: null,
        createdAt: '2026-12-30T00:00:00.000Z',
        updatedAt: '2026-12-30T00:00:00.000Z',
      },
    ];
    const out: string[] = [];

    const code = await projectListCommand.runRaw(depsOf(tmpdir(), out), [
      '--json',
    ]);

    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(out.join('\n'))).toMatchObject([
      {
        id: 'proj-listed',
        configJson: { remoteUrl: 'https://github.com/org/listed.git' },
      },
    ]);
  });
});

describe('gc cell commands', () => {
  it('lists active cells in json and text formats', async () => {
    state.cells = [
      {
        cellId: 'cell-1',
        state: 'busy',
        pid: 123,
        jobId: 'job-9',
        startedAt: '2026-12-30T00:00:00.000Z',
      },
    ];
    const jsonOut: string[] = [];
    expect(
      await cellListCommand.runRaw(depsOf(tmpdir(), jsonOut), ['--json']),
    ).toBe(EXIT.ok);
    expect(JSON.parse(jsonOut.join('\n'))).toMatchObject({
      desired: 1,
      crashLoop: false,
      cells: [{ cellId: 'cell-1', jobId: 'job-9' }],
    });

    const textOut: string[] = [];
    expect(await cellListCommand.runRaw(depsOf(tmpdir(), textOut), [])).toBe(
      EXIT.ok,
    );
    expect(textOut.join('\n')).toContain('cell-1');
  });

  it('scales cells with optional force flag and rejects invalid counts', async () => {
    const out: string[] = [];
    expect(
      await cellScaleCommand.runRaw(depsOf(tmpdir(), out), ['2', '--force']),
    ).toBe(EXIT.ok);
    expect(state.calls).toContainEqual({
      op: 'cells.scale',
      args: { count: 2, force: true },
    });

    await expect(
      cellScaleCommand.runRaw(depsOf(tmpdir(), []), ['nope']),
    ).rejects.toBeInstanceOf(CliError);
  });
});

describe('order projectId forwarding', () => {
  it('forwards resolved projectId on gc order import', async () => {
    const repo = makeRepo();
    const out: string[] = [];
    const processes = createProcessAdapter();
    const git = {
      ...createGitAdapter(processes),
      headSha: async () => 'sha-base',
      acquireRemoteLock: async () => 'acquired' as const,
      releaseRemoteLock: async () => undefined,
      listRemoteLocks: async () => [],
    };

    const code = await runImport(depsOf(repo, out, { git }), [], {
      json: true,
    });

    expect(code).toBe(EXIT.ok);
    expect(state.calls).toContainEqual({
      op: 'orders.list',
      args: { limit: 100, cursor: '0', projectId: 'proj-alpha' },
    });
    const importCall = state.calls.find((call) => call.op === 'orders.import');
    expect(importCall?.args).toMatchObject({ projectId: 'proj-alpha' });
  });

  it('forwards resolved projectId on gc order run', async () => {
    const repo = makeRepo();
    const out: string[] = [];

    const code = await runRun(depsOf(repo, out), '#12', { noDeliver: true });

    expect(code).toBe(EXIT.ok);
    const importCall = state.calls.find((call) => call.op === 'orders.import');
    expect(importCall?.args).toMatchObject({ projectId: 'proj-alpha' });
  });
});
