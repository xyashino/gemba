import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import type { CellFactoryClient } from '@repo/factory-client/cell-client';
import { hostTimelinePathOf } from '@repo/line/cells';
import type { FsPort } from '@repo/os-kit/ports/fs.port';
import type { RunnerPort } from '@repo/runners/runner.port';
import type { ForgePort } from '../ports/forge.port.ts';
import type { GitPort } from '../ports/git.port.ts';
import { loadLine, roleOf } from '../runtime/context.ts';
import type { WarmSession, WarmSessionHolder } from '../runtime/context.ts';
import { runCellLoop } from '../runtime/loop.ts';

const NOW = '2026-12-31T00:00:00.000Z';
const HOST_DATA_DIR = '/host/data/gc';
const HOST_CONFIG_DIR = '/host/config/gc';

const lineYaml = (name: string): string => `name: ${name}
description: Test line
operators:
  builder:
    profile: builder
    runner: claude
    model: haiku
    timeout: 60m
    permission: write
stations:
  - id: build
    kind: operator
    operator: builder
    inputs: []
deliver:
  commit: build.commit
  report: build.report
  to: new-pr
  requireAdr: false
`;

const makeRunner = (): RunnerPort => ({
  start: async () => ({ id: 'h-1', pid: 1 }),
  wait: async () => ({ exitCode: 0 }),
  abort: async () => true,
  send: async () => false,
});

const makeFs = (initial: Record<string, string> = {}) => {
  const files = new Map<string, string>(Object.entries(initial));
  const fs: FsPort = {
    exists: async (path) => files.has(path),
    readText: async (path) => {
      const value = files.get(path);
      if (value === undefined) throw new Error(`missing file: ${path}`);
      return value;
    },
    writeText: async (path, text) => {
      files.set(path, text);
    },
    appendText: async (path, text) => {
      files.set(path, `${files.get(path) ?? ''}${text}`);
    },
    remove: async (path) => {
      files.delete(path);
    },
    removeDir: async () => undefined,
    list: async () => [],
    filesAt: async () => [],
    readStdin: async () => '',
  };
  return { fs, files };
};

const assignmentFor = (
  projectId: string,
  rootPath: string,
  orderId: string,
): JobAssignment => ({
  project: {
    id: projectId,
    name: projectId,
    adapter: 'git-forge',
    rootPath,
    configJson: null,
  },
  job: {
    id: `job-${projectId}-${orderId}`,
    projectId,
    orderId,
    stepId: `step-${orderId}`,
    cellId: 'cell_1',
    stationId: 'build',
    attempt: 1,
    status: 'running',
    runner: null,
    model: null,
    tier: null,
    durationMs: null,
    session: null,
    costUsd: null,
    usage: null,
    startedAt: NOW,
    finishedAt: null,
  },
  order: {
    id: orderId,
    projectId,
    slug: orderId,
    title: orderId,
    body: 'body',
    line: 'standard',
    type: null,
    priority: 'medium',
    status: 'running',
    parentSlug: null,
    planId: null,
    issueNumber: null,
    issueUrl: null,
    prUrl: null,
    prNumber: null,
    externalRef: null,
    inputJson: null,
    artifactJson: null,
    resetWorkspace: false,
    prOutcome: null,
    createdAt: NOW,
    updatedAt: NOW,
    startedAt: NOW,
    deliveredAt: null,
    mergedAt: null,
    runOptions: null,
  },
  steps: [],
  jobs: [],
  parentBranch: null,
  freshWorktree: false,
  feedback: null,
  incident: null,
});

describe('global cell pool runtime', () => {
  it('resolves lines and roles from project first, then host config dir', async () => {
    const { fs } = makeFs({
      '/repo-a/.genba/lines/standard.yml': lineYaml('project-line'),
      [join(HOST_CONFIG_DIR, 'lines', 'standard.yml')]: lineYaml('host-line'),
      [join(HOST_CONFIG_DIR, 'lines', 'shared.yml')]: lineYaml('host-line'),
      [join(HOST_CONFIG_DIR, 'roles', 'custom.md')]:
        '---\nid: custom\nstage: runtime\n---\n# Custom host role\n',
    });

    const fromProject = await loadLine(
      fs,
      '/repo-a',
      'standard',
      undefined,
      undefined,
      HOST_CONFIG_DIR,
    );
    const fromHost = await loadLine(
      fs,
      '/repo-a',
      'shared',
      undefined,
      undefined,
      HOST_CONFIG_DIR,
    );
    const role = await roleOf(
      { fs, repoRoot: '/repo-a', hostConfigDir: HOST_CONFIG_DIR },
      'custom',
    );

    expect(fromProject.name).toBe('project-line');
    expect(fromHost.name).toBe('host-line');
    expect(role.prompt.body).toContain('Custom host role');
  });

  it('reports env_error cleanly and writes timeline to host data dir when rootPath is missing', async () => {
    const { fs, files } = makeFs();
    const stop = new AbortController();
    const outcomes: Array<string> = [];
    const api: CellFactoryClient = {
      claim: async () => ({
        code: 200,
        assignment: assignmentFor('proj-missing', '/does-not-exist', 'ord-1'),
      }),
      completeJob: async (_id, body) => {
        outcomes.push(body.outcome.kind);
        stop.abort();
        return {
          code: 200,
          job: assignmentFor('proj-missing', '/does-not-exist', 'ord-1').job,
        };
      },
      trackRunner: async () => ({ code: 200, ok: true }),
      recordEvent: async () => ({ code: 200, ok: true }),
    };

    await runCellLoop({
      cellId: 'cell_1',
      hostDataDir: HOST_DATA_DIR,
      hostConfigDir: HOST_CONFIG_DIR,
      api,
      fs,
      git: {} as GitPort,
      runner: makeRunner(),
      catalog: { list: () => [], has: () => true } as never,
      operator: {
        start: async () => ({
          url: 'http://127.0.0.1:1',
          token: 't',
          close: async () => undefined,
        }),
      } as never,
      rootLock: { acquire: async () => () => undefined } as never,
      forgeOf: () => ({}) as ForgePort,
      selfCommand: [],
      clock: { now: () => 1_000, sleep: async () => undefined },
      signal: stop.signal,
      trackRunner: async () => undefined,
      log: () => undefined,
    });

    expect(outcomes).toEqual(['env_error']);
    expect(files.has(hostTimelinePathOf(HOST_DATA_DIR, 'cell_1'))).toBe(true);
    expect(files.get(hostTimelinePathOf(HOST_DATA_DIR, 'cell_1'))).toContain(
      'env_error',
    );
  });

  it('tears down warm session when projectId changes even if order id matches', async () => {
    const manifest = JSON.stringify({
      version: 1,
      project: 'proj-b',
      git: { provider: 'github', host: 'github.com', baseBranch: 'main' },
      defaults: { line: 'standard' },
      operators: { builder: { runner: 'codex', profile: 'default' } },
    });
    const { fs } = makeFs({
      '/repo-b/.genba/config.json': manifest,
      '/repo-b/.genba/lines/standard.yml': lineYaml('standard'),
    });
    let tornDown = 0;
    let active: WarmSession | undefined = {
      handle: { id: 'h-1', pid: 1 },
      projectId: 'proj-a',
      orderId: 'ord-1',
      stationId: 'build',
      runner: 'codex',
      profile: 'default',
      permission: 'write',
      command: 'codex',
      warmRetriesUsed: 0,
      setHandler: () => undefined,
      setStatusHandler: () => undefined,
      closeEndpoint: async () => undefined,
    };
    const warmSession: WarmSessionHolder = {
      get: () => active,
      set: (next) => {
        active = next;
      },
      teardown: async () => {
        tornDown += 1;
        active = undefined;
      },
    };
    const stop = new AbortController();
    const api: CellFactoryClient = {
      claim: async () => ({
        code: 200,
        assignment: assignmentFor('proj-b', '/repo-b', 'ord-1'),
      }),
      completeJob: async () => {
        stop.abort();
        return {
          code: 200,
          job: assignmentFor('proj-b', '/repo-b', 'ord-1').job,
        };
      },
      trackRunner: async () => ({ code: 200, ok: true }),
      recordEvent: async () => ({ code: 200, ok: true }),
    };

    const partialGit: Partial<GitPort> = {
      excludeLocally: async () => undefined,
      branchHead: async () => null,
      worktreeAdd: async () => undefined,
      baseRef: async () => 'origin/main',
    };
    await runCellLoop({
      cellId: 'cell_1',
      hostDataDir: HOST_DATA_DIR,
      hostConfigDir: HOST_CONFIG_DIR,
      api,
      fs,
      git: partialGit as GitPort,
      runner: makeRunner(),
      catalog: { list: () => [], has: () => true } as never,
      operator: {
        start: async () => ({
          url: 'http://127.0.0.1:1',
          token: 't',
          close: async () => undefined,
        }),
      } as never,
      rootLock: { acquire: async () => () => undefined } as never,
      forgeOf: () => ({}) as ForgePort,
      selfCommand: [],
      clock: { now: () => 1_000, sleep: async () => undefined },
      signal: stop.signal,
      trackRunner: async () => undefined,
      log: () => undefined,
      warmSession,
    });

    expect(tornDown).toBeGreaterThanOrEqual(1);
    expect(active).toBeUndefined();
  });
});
