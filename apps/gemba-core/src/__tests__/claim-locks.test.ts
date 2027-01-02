import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ForgePort, GitPort } from '@repo/cell/probes';
import { createCliFactoryClient } from '@repo/factory-client/cli-client';
import { parseRepoManifest } from '@repo/line/manifest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CliDeps } from '../cli/context.ts';
import { runCli } from '../cli/main.ts';
import { syncIssueOrders } from '../cli/services/issue-orders-sync.ts';
import { EXIT } from '../domain/exit-codes.ts';

type ForgeIssue = Awaited<ReturnType<ForgePort['getIssue']>>;

const daemon = vi.hoisted(() => ({
  existingOrders: [] as Array<Record<string, unknown>>,
  imported: [] as Array<Record<string, unknown>>,
  failImport: false,
}));

vi.mock('../cli/daemon-link.ts', () => ({
  resolveProjectOf: async () => ({
    id: 'default',
    name: 'demo',
    adapter: 'git-forge',
    rootPath: '/tmp',
    maxCells: 1,
    configJson: null,
    createdAt: '2026-12-31T00:00:00.000Z',
    updatedAt: '2026-12-31T00:00:00.000Z',
  }),
  ensureDaemon: async () => ({
    api: {
      orders: {
        list: async () => ({
          code: 200,
          items: daemon.existingOrders,
          nextCursor: null,
        }),
        import: async (payload: { orders: Array<Record<string, unknown>> }) => {
          if (daemon.failImport) throw new Error('sqlite busy');
          daemon.imported.push(...payload.orders);
          return {
            code: 200,
            imported: payload.orders.length,
            updated: 0,
            cancelled: 0,
            skipped: 0,
          };
        },
      },
    },
    health: {
      code: 200,
      host: 'vps-eu',
      version: '0.1.0',
      projectsCount: 1,
      pid: 1,
      eventSeq: 0,
      desired: 1,
      crashLoop: false,
      cells: [],
    },
    url: 'http://127.0.0.1:7072',
  }),
}));

const tempDirs: string[] = [];

const makeRepo = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'genba-claim-locks-'));
  tempDirs.push(root);
  mkdirSync(join(root, '.genba/lines'), { recursive: true });
  writeFileSync(
    join(root, '.genba/config.json'),
    JSON.stringify({
      project: 'demo',
      git: { provider: 'github', host: 'github.com', baseBranch: 'main' },
      orders: { label: 'genba:order', syncStatusLabels: true },
      defaults: { line: 'standard' },
      operators: {},
      mechanic: {
        profile: 'mechanic',
        runner: 'codex',
        timeout: '20m',
        permission: 'write',
      },
    }),
  );
  writeFileSync(join(root, '.genba/lines/standard.yml'), 'name: standard\n');
  return root;
};

const makeIssue = (
  number: number,
  labels: string[],
  body = 'Do work',
): ForgeIssue => ({
  number,
  url: `https://github.com/acme/app/issues/${number}`,
  title: `Issue ${number}`,
  body,
  state: 'open',
  labels,
  updatedAt: '2026-12-31T00:00:00.000Z',
});

const makeGit = (
  overrides: Partial<
    Pick<GitPort, 'headSha' | 'acquireRemoteLock' | 'releaseRemoteLock'>
  > = {},
): Pick<
  GitPort,
  'headSha' | 'acquireRemoteLock' | 'releaseRemoteLock' | 'listRemoteLocks'
> => ({
  headSha: vi.fn(async () => 'sha-base'),
  acquireRemoteLock: vi.fn(async () => 'acquired' as const),
  releaseRemoteLock: vi.fn(async () => undefined),
  listRemoteLocks: vi.fn(async () => []),
  ...overrides,
});

const makeForge = (issues: ForgeIssue[]) => {
  const byNumber = new Map(issues.map((issue) => [issue.number, issue]));
  const setIssueLabels = vi.fn<ForgePort['setIssueLabels']>(async () => []);
  const forge: Pick<ForgePort, 'listIssues' | 'getIssue' | 'setIssueLabels'> = {
    listIssues: vi.fn(async () => issues),
    getIssue: vi.fn(async (_cwd, issueNumber) => {
      const found = byNumber.get(issueNumber);
      if (!found) throw new Error(`missing #${issueNumber}`);
      return found;
    }),
    setIssueLabels,
  };
  return { forge, setIssueLabels };
};

const makeDeps = (
  root: string,
  out: string[],
  err: string[],
  forge: Pick<ForgePort, 'listIssues' | 'getIssue' | 'setIssueLabels'>,
  git: ReturnType<typeof makeGit>,
): CliDeps => ({
  cwd: root,
  port: 7072,
  selfCommand: [],
  version: null,
  buildCommit: null,
  sourceDir: null,
  binaryPath: 'genba',
  git: git as GitPort,
  process: {
    run: async () => ({
      exitCode: 0,
      stdout: `${join(root, '.git')}\n`,
      stderr: '',
    }),
    spawnDetached: async () => {
      throw new Error('unused');
    },
    isAlive: () => false,
    parentPid: () => 0,
    terminate: () => {},
    forceKill: () => {},
    signalGroup: () => {},
    isGroupAlive: () => false,
    commandOf: async () => null,
    probeUrl: async () => false,
  },
  catalog: {} as CliDeps['catalog'],
  forgeOf: () => forge as ForgePort,
  out: (text) => out.push(text),
  err: (text) => err.push(text),
});

afterEach(() => {
  daemon.existingOrders = [];
  daemon.imported = [];
  daemon.failImport = false;
  delete process.env['GC_HOST_NAME'];
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('multi-vps claim locks and host labels', () => {
  it('skips issues owned by another host or already running/blocked/delivered without pushing locks', async () => {
    const issues = [
      makeIssue(1, ['genba:order', 'genba:host:vps-us']),
      makeIssue(2, ['genba:order', 'genba:running']),
      makeIssue(3, ['genba:order', 'genba:blocked']),
      makeIssue(4, ['genba:order', 'genba:delivered']),
      makeIssue(5, ['genba:order']),
    ];
    const { forge, setIssueLabels } = makeForge(issues);
    const git = makeGit();
    const posted: Array<{ orders: Array<{ issueNumber: number }> }> = [];
    const api = createCliFactoryClient({
      url: 'http://127.0.0.1:7072',
      token: 'tok',
      fetch: async (input, init) => {
        const url = new URL(input);
        if (init.method === 'GET' && url.pathname === '/api/v1/orders') {
          return new Response(
            JSON.stringify({ code: 200, items: [], nextCursor: null }),
            { status: 200 },
          );
        }
        if (
          init.method === 'POST' &&
          url.pathname === '/api/v1/orders/import'
        ) {
          posted.push(JSON.parse(String(init.body)));
          return new Response(
            JSON.stringify({
              code: 200,
              imported: 1,
              updated: 0,
              cancelled: 0,
              skipped: 0,
            }),
            { status: 200 },
          );
        }
        throw new Error(`unexpected ${init.method} ${url.pathname}`);
      },
    });

    const result = await syncIssueOrders({
      repoRoot: '/repo',
      manifest: parseRepoManifest({
        project: 'demo',
        git: { provider: 'github' },
        orders: { label: 'genba:order', syncStatusLabels: true },
      }),
      forge,
      api,
      git,
      host: 'vps-eu',
    });

    expect(result.imported).toBe(1);
    expect(git.acquireRemoteLock).toHaveBeenCalledTimes(1);
    expect(git.acquireRemoteLock).toHaveBeenCalledWith(
      '/repo',
      'refs/genba/locks/order-5',
      'sha-base',
    );
    expect(posted[0]?.orders.map((order) => order.issueNumber)).toEqual([5]);
    expect(setIssueLabels).toHaveBeenCalledWith(
      expect.objectContaining({
        issueNumber: 5,
        add: expect.arrayContaining([
          expect.objectContaining({ name: 'genba:queued' }),
          expect.objectContaining({ name: 'genba:host:vps-eu' }),
        ]),
      }),
    );
  });

  it('auto-imports a new issue in a plan already owned by this host without re-acquiring the plan lock', async () => {
    const issues = [
      makeIssue(
        20,
        ['genba:order', 'genba:plan:alpha', 'genba:host:vps-eu'],
        '---\nplan: alpha\n---\nNew task',
      ),
    ];
    const { forge } = makeForge(issues);
    const git = makeGit();
    const api = createCliFactoryClient({
      url: 'http://127.0.0.1:7072',
      token: 'tok',
      fetch: async (input, init) => {
        const url = new URL(input);
        if (init.method === 'GET' && url.pathname === '/api/v1/orders') {
          return new Response(
            JSON.stringify({
              code: 200,
              items: [
                {
                  id: 'ord-19',
                  projectId: 'default',
                  slug: '19-first',
                  title: 'First',
                  body: '',
                  line: 'standard',
                  type: null,
                  priority: 'medium',
                  status: 'queued',
                  parentSlug: null,
                  planId: 'alpha',
                  externalRef: null,
                  inputJson: null,
                  artifactJson: null,
                  issueNumber: 19,
                  issueUrl: 'https://github.com/acme/app/issues/19',
                  prUrl: null,
                  prNumber: null,
                  prOutcome: null,
                  resetWorkspace: false,
                  createdAt: '2026-12-31T00:00:00.000Z',
                  updatedAt: '2026-12-31T00:00:00.000Z',
                  startedAt: null,
                  deliveredAt: null,
                  mergedAt: null,
                  runOptions: null,
                  waitingOn: null,
                },
              ],
              nextCursor: null,
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            code: 200,
            imported: 1,
            updated: 0,
            cancelled: 0,
            skipped: 0,
          }),
          { status: 200 },
        );
      },
    });

    const result = await syncIssueOrders({
      repoRoot: '/repo',
      manifest: parseRepoManifest({
        project: 'demo',
        git: { provider: 'github' },
        orders: { label: 'genba:order', syncStatusLabels: true },
      }),
      forge,
      api,
      git,
      host: 'vps-eu',
    });

    expect(result.imported).toBe(1);
    expect(git.acquireRemoteLock).not.toHaveBeenCalled();
  });

  it('releases the acquired lock if local queue import fails', async () => {
    const { forge } = makeForge([makeIssue(30, ['genba:order'])]);
    const git = makeGit();
    const api = createCliFactoryClient({
      url: 'http://127.0.0.1:7072',
      token: 'tok',
      fetch: async (input, init) => {
        const url = new URL(input);
        if (init.method === 'GET' && url.pathname === '/api/v1/orders') {
          return new Response(
            JSON.stringify({ code: 200, items: [], nextCursor: null }),
            { status: 200 },
          );
        }
        return new Response('boom', { status: 500 });
      },
    });

    await expect(
      syncIssueOrders({
        repoRoot: '/repo',
        manifest: parseRepoManifest({
          project: 'demo',
          git: { provider: 'github' },
          orders: { label: 'genba:order', syncStatusLabels: true },
        }),
        forge,
        api,
        git,
        host: 'vps-eu',
      }),
    ).rejects.toThrow();

    expect(git.acquireRemoteLock).toHaveBeenCalledWith(
      '/repo',
      'refs/genba/locks/order-30',
      'sha-base',
    );
    expect(git.releaseRemoteLock).toHaveBeenCalledWith(
      '/repo',
      'refs/genba/locks/order-30',
    );
  });

  it('keeps the lock and records a warning when label update fails after enqueue', async () => {
    const { forge } = makeForge([makeIssue(31, ['genba:order'])]);
    forge.setIssueLabels = vi.fn(async () => {
      throw new Error('label api down');
    });
    const git = makeGit();
    const api = createCliFactoryClient({
      url: 'http://127.0.0.1:7072',
      token: 'tok',
      fetch: async (input, init) => {
        const url = new URL(input);
        if (init.method === 'GET' && url.pathname === '/api/v1/orders') {
          return new Response(
            JSON.stringify({ code: 200, items: [], nextCursor: null }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            code: 200,
            imported: 1,
            updated: 0,
            cancelled: 0,
            skipped: 0,
          }),
          { status: 200 },
        );
      },
    });

    const result = await syncIssueOrders({
      repoRoot: '/repo',
      manifest: parseRepoManifest({
        project: 'demo',
        git: { provider: 'github' },
        orders: { label: 'genba:order', syncStatusLabels: true },
      }),
      forge,
      api,
      git,
      host: 'vps-eu',
    });

    expect(result.imported).toBe(1);
    expect(result.warnings?.[0]).toContain('label api down');
    expect(git.releaseRemoteLock).not.toHaveBeenCalled();
  });

  it('claims a whole plan with gc plan import and releases it on gc plan unlock', async () => {
    process.env['GC_HOST_NAME'] = 'vps-eu';
    const root = makeRepo();
    const { forge, setIssueLabels } = makeForge([
      makeIssue(10, ['genba:order'], '---\nplan: launch\n---\nStep 1'),
      makeIssue(
        11,
        ['genba:order'],
        '---\nplan: launch\nparent: "#10"\n---\nStep 2',
      ),
    ]);
    const git = makeGit();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['plan', 'import', 'launch', '--json'],
      makeDeps(root, out, err, forge, git),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(git.acquireRemoteLock).toHaveBeenCalledWith(
      root,
      'refs/genba/locks/plan-launch',
      'sha-base',
    );
    expect(daemon.imported).toHaveLength(2);
    expect(setIssueLabels).toHaveBeenCalledTimes(2);
    expect(JSON.parse(out.join('\n'))).toMatchObject({
      planId: 'launch',
      host: 'vps-eu',
      imported: 2,
      issues: [10, 11],
    });

    const unlockForge = makeForge([
      makeIssue(10, [
        'genba:order',
        'genba:plan:launch',
        'genba:host:vps-eu',
        'genba:delivered',
      ]),
      makeIssue(11, [
        'genba:order',
        'genba:plan:launch',
        'genba:host:vps-eu',
        'genba:running',
      ]),
    ]);
    const unlockOut: string[] = [];
    const unlockErr: string[] = [];
    const unlockCode = await runCli(
      ['plan', 'unlock', 'launch', '--json'],
      makeDeps(root, unlockOut, unlockErr, unlockForge.forge, git),
    );

    expect(unlockCode).toBe(EXIT.ok);
    expect(git.releaseRemoteLock).toHaveBeenCalledWith(
      root,
      'refs/genba/locks/plan-launch',
    );
    expect(unlockForge.setIssueLabels).toHaveBeenCalledTimes(1);
    expect(unlockForge.setIssueLabels).toHaveBeenCalledWith({
      cwd: root,
      issueNumber: 11,
      remove: expect.arrayContaining(['genba:running', 'genba:host:vps-eu']),
    });
  });

  it('refuses gc plan import when another host already holds the lock', async () => {
    process.env['GC_HOST_NAME'] = 'vps-eu';
    const root = makeRepo();
    const { forge } = makeForge([
      makeIssue(10, ['genba:order'], '---\nplan: launch\n---\nStep 1'),
    ]);
    const git = makeGit({
      acquireRemoteLock: vi.fn(async () => 'already_locked' as const),
    });
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['plan', 'import', 'launch'],
      makeDeps(root, out, err, forge, git),
    );

    expect(code).toBe(EXIT.refused);
    expect(err.join('\n')).toContain('already claimed by another host');
    expect(daemon.imported).toHaveLength(0);
  });

  it('releases a single order lock and clears active labels with gc order unlock', async () => {
    const root = makeRepo();
    const { forge, setIssueLabels } = makeForge([
      makeIssue(42, ['genba:order', 'genba:running', 'genba:host:vps-eu']),
    ]);
    const git = makeGit();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'unlock', '#42', '--json'],
      makeDeps(root, out, err, forge, git),
    );

    expect(code).toBe(EXIT.ok);
    expect(git.releaseRemoteLock).toHaveBeenCalledWith(
      root,
      'refs/genba/locks/order-42',
    );
    expect(setIssueLabels).toHaveBeenCalledWith({
      cwd: root,
      issueNumber: 42,
      remove: ['genba:running', 'genba:host:vps-eu'],
    });
    expect(JSON.parse(out.join('\n'))).toMatchObject({
      issueNumber: 42,
      unlocked: true,
    });
  });

  it('labels every issue when importing multiple open issues in the same unclaimed plan', async () => {
    const issues = [
      makeIssue(10, ['genba:order'], '---\nplan: launch\n---\nStep 1'),
      makeIssue(
        11,
        ['genba:order'],
        '---\nplan: launch\nparent: "#10"\n---\nStep 2',
      ),
    ];
    const { forge, setIssueLabels } = makeForge(issues);
    const git = makeGit();
    const api = createCliFactoryClient({
      url: 'http://127.0.0.1:7072',
      token: 'tok',
      fetch: async (input, init) => {
        const url = new URL(input);
        if (init.method === 'GET' && url.pathname === '/api/v1/orders') {
          return new Response(
            JSON.stringify({ code: 200, items: [], nextCursor: null }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            code: 200,
            imported: 2,
            updated: 0,
            cancelled: 0,
            skipped: 0,
          }),
          { status: 200 },
        );
      },
    });

    const result = await syncIssueOrders({
      repoRoot: '/repo',
      manifest: parseRepoManifest({
        project: 'demo',
        git: { provider: 'github' },
        orders: { label: 'genba:order', syncStatusLabels: true },
      }),
      forge,
      api,
      git,
      host: 'vps-eu',
    });

    expect(result.imported).toBe(2);
    expect(git.acquireRemoteLock).toHaveBeenCalledTimes(1);
    expect(git.acquireRemoteLock).toHaveBeenCalledWith(
      '/repo',
      'refs/genba/locks/plan-launch',
      'sha-base',
    );
    expect(setIssueLabels).toHaveBeenCalledTimes(2);
    for (const issueNumber of [10, 11]) {
      expect(setIssueLabels).toHaveBeenCalledWith(
        expect.objectContaining({
          issueNumber,
          add: expect.arrayContaining([
            expect.objectContaining({ name: 'genba:queued' }),
            expect.objectContaining({ name: 'genba:host:vps-eu' }),
            expect.objectContaining({ name: 'genba:plan:launch' }),
          ]),
        }),
      );
    }
  });

  it('labels a new issue in an owned plan even when a standalone order is claimed in the same batch', async () => {
    const issues = [
      makeIssue(20, ['genba:order'], '---\nplan: alpha\n---\nNew plan task'),
      makeIssue(21, ['genba:order'], 'Standalone task'),
    ];
    const { forge, setIssueLabels } = makeForge(issues);
    const git = makeGit();
    const api = createCliFactoryClient({
      url: 'http://127.0.0.1:7072',
      token: 'tok',
      fetch: async (input, init) => {
        const url = new URL(input);
        if (init.method === 'GET' && url.pathname === '/api/v1/orders') {
          return new Response(
            JSON.stringify({
              code: 200,
              items: [
                {
                  id: 'ord-19',
                  projectId: 'default',
                  slug: '19-first',
                  title: 'First',
                  body: '',
                  line: 'standard',
                  type: null,
                  priority: 'medium',
                  status: 'queued',
                  parentSlug: null,
                  planId: 'alpha',
                  externalRef: null,
                  inputJson: null,
                  artifactJson: null,
                  issueNumber: 19,
                  issueUrl: 'https://github.com/acme/app/issues/19',
                  prUrl: null,
                  prNumber: null,
                  prOutcome: null,
                  resetWorkspace: false,
                  createdAt: '2026-12-31T00:00:00.000Z',
                  updatedAt: '2026-12-31T00:00:00.000Z',
                  startedAt: null,
                  deliveredAt: null,
                  mergedAt: null,
                  runOptions: null,
                  waitingOn: null,
                },
              ],
              nextCursor: null,
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            code: 200,
            imported: 2,
            updated: 0,
            cancelled: 0,
            skipped: 0,
          }),
          { status: 200 },
        );
      },
    });

    const result = await syncIssueOrders({
      repoRoot: '/repo',
      manifest: parseRepoManifest({
        project: 'demo',
        git: { provider: 'github' },
        orders: { label: 'genba:order', syncStatusLabels: true },
      }),
      forge,
      api,
      git,
      host: 'vps-eu',
    });

    expect(result.imported).toBe(2);
    expect(git.acquireRemoteLock).toHaveBeenCalledTimes(1);
    expect(git.acquireRemoteLock).toHaveBeenCalledWith(
      '/repo',
      'refs/genba/locks/order-21',
      'sha-base',
    );
    expect(setIssueLabels).toHaveBeenCalledTimes(2);
    expect(setIssueLabels).toHaveBeenCalledWith(
      expect.objectContaining({
        issueNumber: 20,
        add: expect.arrayContaining([
          expect.objectContaining({ name: 'genba:queued' }),
          expect.objectContaining({ name: 'genba:host:vps-eu' }),
          expect.objectContaining({ name: 'genba:plan:alpha' }),
        ]),
      }),
    );
    expect(setIssueLabels).toHaveBeenCalledWith(
      expect.objectContaining({
        issueNumber: 21,
        add: expect.arrayContaining([
          expect.objectContaining({ name: 'genba:queued' }),
          expect.objectContaining({ name: 'genba:host:vps-eu' }),
        ]),
      }),
    );
  });
});
