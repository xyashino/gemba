import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ForgePort } from '@repo/cell/probes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CliDeps } from '../cli/context.ts';
import { submitAndFollowOrder } from '../cli/commands/orders.ts';
import type { InboxResult } from '../cli/commands/orders.ts';
import { runCli } from '../cli/main.ts';
import { EXIT } from '../domain/exit-codes.ts';

type ForgeIssue = Awaited<ReturnType<ForgePort['getIssue']>>;

const daemon = vi.hoisted(() => ({
  running: false,
  existingOrders: [] as Array<Record<string, unknown>>,
  imported: [] as Array<Record<string, unknown>>,
  requests: [] as Array<{ method: string; path: string; body?: unknown }>,
}));

vi.mock('../cli/daemon-link.ts', () => ({
  resolveProjectOf: async () => ({
    id: 'proj-demo',
    name: 'demo',
    adapter: 'git-forge',
    rootPath: '/tmp',
    maxCells: 1,
    configJson: null,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
  }),
  findDaemon: async () =>
    daemon.running
      ? {
          api: {
            orders: {
              list: async (query?: Record<string, unknown>) => {
                daemon.requests.push({
                  method: 'GET',
                  path: '/orders',
                  body: query,
                });
                return {
                  code: 200,
                  items: daemon.existingOrders,
                  nextCursor: null,
                };
              },
              get: async (slug: string) => {
                daemon.requests.push({
                  method: 'GET',
                  path: `/orders/${encodeURIComponent(slug)}`,
                });
                const imported = daemon.imported.find(
                  (order) => order.slug === slug,
                );
                return {
                  code: 200,
                  order: {
                    id: `id-${slug}`,
                    slug,
                    title: slug,
                    body: 'body',
                    line: 'standard',
                    type: null,
                    priority: 'medium',
                    status: 'delivered',
                    parentSlug: null,
                    planId: null,
                    issueNumber: 42,
                    issueUrl: 'https://github.com/acme/app/issues/42',
                    prUrl: 'https://github.com/acme/app/pull/7',
                    prNumber: 7,
                    externalRef: null,
                    inputJson: imported?.inputJson ?? null,
                    artifactJson: null,
                    resetWorkspace: false,
                    prOutcome: 'open',
                    createdAt: '2026-12-27T00:00:00.000Z',
                    updatedAt: '2026-12-27T00:00:00.000Z',
                    startedAt: null,
                    deliveredAt: null,
                    mergedAt: null,
                  },
                  waitingOn: null,
                  steps: [],
                  jobs: [],
                };
              },
            },
          },
          health: {
            code: 200,
            host: 'test-host',
            version: '0.1.0',
            projectsCount: 1,
            pid: 1,
            eventSeq: 0,
            desired: 1,
            crashLoop: false,
            cells: [],
          },
          url: 'http://127.0.0.1:7072',
        }
      : null,
  ensureDaemon: async () => ({
    api: {
      orders: {
        list: async (query?: Record<string, unknown>) => {
          daemon.requests.push({ method: 'GET', path: '/orders', body: query });
          return {
            code: 200,
            items: daemon.existingOrders,
            nextCursor: null,
          };
        },
        import: async (payload: { orders: Array<Record<string, unknown>> }) => {
          daemon.requests.push({
            method: 'POST',
            path: '/orders/import',
            body: payload,
          });
          daemon.imported.push(...payload.orders);
          return {
            code: 200,
            imported: payload.orders.length,
            updated: 0,
            cancelled: 0,
            skipped: 0,
          };
        },
        get: async (slug: string) => {
          daemon.requests.push({
            method: 'GET',
            path: `/orders/${encodeURIComponent(slug)}`,
          });
          return {
            code: 200,
            order: {
              id: `id-${slug}`,
              slug,
              title: slug,
              body: 'body',
              line: 'standard',
              type: null,
              priority: 'medium',
              status: 'delivered',
              parentSlug: null,
              planId: null,
              issueNumber: 42,
              issueUrl: 'https://github.com/acme/app/issues/42',
              prUrl: 'https://github.com/acme/app/pull/7',
              prNumber: 7,
              prOutcome: 'open',
              createdAt: '2026-12-27T00:00:00.000Z',
              updatedAt: '2026-12-27T00:00:00.000Z',
              startedAt: null,
              deliveredAt: null,
              mergedAt: null,
            },
            waitingOn: null,
            steps: [],
            jobs: [],
          };
        },
      },
    },
    health: {
      code: 200,
      host: 'test-host',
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
  requireDaemon: async () => {
    if (!daemon.running) {
      throw new Error('unexpected requireDaemon');
    }
    return {
      api: {
        orders: {
          get: async (slug: string) => {
            daemon.requests.push({
              method: 'GET',
              path: `/orders/${encodeURIComponent(slug)}`,
            });
            const imported = daemon.imported.find(
              (order) => order.slug === slug,
            );
            return {
              code: 200,
              order: {
                id: `id-${slug}`,
                slug,
                title: slug,
                body: 'body',
                line: 'standard',
                type: null,
                priority: 'medium',
                status: 'queued',
                parentSlug: null,
                planId: null,
                issueNumber: 99,
                issueUrl: 'https://github.com/acme/app/issues/99',
                prUrl: null,
                prNumber: null,
                externalRef: null,
                inputJson: imported?.inputJson ?? null,
                artifactJson: null,
                resetWorkspace: false,
                prOutcome: null,
                createdAt: '2026-12-27T00:00:00.000Z',
                updatedAt: '2026-12-27T00:00:00.000Z',
                startedAt: null,
                deliveredAt: null,
                mergedAt: null,
              },
              waitingOn: null,
              steps: [],
              jobs: [],
            };
          },
        },
      },
      health: {
        code: 200,
        host: 'test-host',
        version: '0.1.0',
        projectsCount: 1,
        pid: 1,
        eventSeq: 0,
        desired: 1,
        crashLoop: false,
        cells: [],
      },
      url: 'http://127.0.0.1:7072',
    };
  },
}));

const tempDirs: string[] = [];

const makeRepo = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'genba-orders-cli-'));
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
  writeFileSync(join(root, '.genba/lines/fast.yml'), 'name: fast\n');
  return root;
};

const makeForge = (issues: ForgeIssue[]): ForgePort => {
  const byNumber = new Map(issues.map((issue) => [issue.number, issue]));
  const forgeFields: Partial<ForgePort> = {
    publishPr: vi.fn(),
    upsertAndonIssue: vi.fn(),
    listIssues: vi.fn(async () => issues),
    getIssue: vi.fn(async (_cwd, issueNumber) => {
      const found = byNumber.get(issueNumber);
      if (!found) throw new Error(`issue #${issueNumber} not found`);
      return found;
    }),
    createIssue: vi.fn(async (spec) => ({
      number: 99,
      url: 'https://github.com/acme/app/issues/99',
      warnings: [],
      ...spec,
    })),
    closeIssue: vi.fn(async () => undefined),
    commentIssue: vi.fn(async () => undefined),
    setIssueLabels: vi.fn(async () => []),
    getPrStatus: vi.fn(),
    getPrInfo: vi.fn(),
    getPrDetails: vi.fn(),
    mergePr: vi.fn(),
    getPrChecks: vi.fn(),
    checkAuth: vi.fn(async () => true),
  };
  return forgeFields as ForgePort;
};

const stubGitFields: Partial<CliDeps['git']> = {
  headSha: vi.fn(async () => 'base123'),
  acquireRemoteLock: vi.fn(async () => 'acquired' as const),
  releaseRemoteLock: vi.fn(async () => undefined),
  listRemoteLocks: vi.fn(async () => []),
};

const makeDeps = (
  root: string,
  out: string[],
  err: string[],
  forge: ForgePort = makeForge([]),
  overrides: Partial<CliDeps> = {},
): CliDeps => ({
  cwd: root,
  port: 7072,
  selfCommand: [],
  version: null,
  buildCommit: null,
  sourceDir: null,
  binaryPath: 'genba',
  git: stubGitFields as CliDeps['git'],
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
  forgeOf: () => forge,
  out: (text) => out.push(text),
  err: (text) => err.push(text),
  ...overrides,
});

const orderRecord = (overrides: Record<string, unknown>) => ({
  id: 'id-1',
  slug: 'order-1',
  title: 'Order 1',
  body: 'body',
  line: 'standard',
  type: null,
  priority: 'medium',
  status: 'queued',
  parentSlug: null,
  planId: null,
  issueNumber: 1,
  issueUrl: 'https://github.com/acme/app/issues/1',
  prUrl: null,
  prNumber: null,
  prOutcome: null,
  createdAt: '2026-12-27T00:00:00.000Z',
  updatedAt: '2026-12-27T00:00:00.000Z',
  startedAt: null,
  deliveredAt: null,
  mergedAt: null,
  waitingOn: null,
  ...overrides,
});

afterEach(() => {
  daemon.running = false;
  daemon.existingOrders = [];
  daemon.imported = [];
  daemon.requests = [];
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('genba orders inbox', () => {
  it('lists ready, known, updated, and invalid issues from the forge', async () => {
    const root = makeRepo();
    daemon.running = true;
    daemon.existingOrders = [
      orderRecord({
        id: 'id-known',
        slug: 'known-order',
        title: 'Known Order',
        body: 'Already in daemon',
        issueNumber: 2,
        issueUrl: 'https://github.com/acme/app/issues/2',
      }),
      orderRecord({
        id: 'id-edited',
        slug: 'edited-order',
        title: 'Old Title',
        body: 'Old body',
        status: 'queued',
        issueNumber: 3,
        issueUrl: 'https://github.com/acme/app/issues/3',
      }),
    ];
    const forge = makeForge([
      {
        number: 1,
        url: 'https://github.com/acme/app/issues/1',
        title: 'Ready Order',
        body: '---\nline: fast\npriority: high\nparent: "#2"\nplan: alpha\n---\n\nDo it\n',
        state: 'open',
        labels: ['genba:order', 'genba:host:vps-eu', 'genba:queued'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
      {
        number: 2,
        url: 'https://github.com/acme/app/issues/2',
        title: 'Known Order',
        body: '---\nslug: known-order\nstatus: queued\n---\n\nAlready in daemon\n',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
      {
        number: 3,
        url: 'https://github.com/acme/app/issues/3',
        title: 'New Title',
        body: '---\nslug: edited-order\n---\n\nNew body\n',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
      {
        number: 4,
        url: 'https://github.com/acme/app/issues/4',
        title: 'Bad Order',
        body: '---\npriority: urgent\n---\n\nInvalid\n',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ]);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'inbox', '--json'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    const parsed = JSON.parse(out.join('\n')) as InboxResult;
    expect(parsed.label).toBe('genba:order');
    expect(parsed.issues.map((item) => [item.issueNumber, item.state])).toEqual(
      [
        [1, 'ready'],
        [2, 'known'],
        [3, 'updated'],
        [4, 'invalid'],
      ],
    );
    expect(parsed.issues[0]).toMatchObject({
      issueNumber: 1,
      slug: '1-ready-order',
      line: 'fast',
      priority: 'high',
      parentSlug: 'known-order',
      planId: 'alpha',
      host: 'vps-eu',
      statusLabel: 'queued',
    });
    expect(parsed.issues[0]).not.toHaveProperty('status');
  });

  it('treats legacy status: draft frontmatter as ready in inbox', async () => {
    const root = makeRepo();
    const forge = makeForge([
      {
        number: 8,
        url: 'https://github.com/acme/app/issues/8',
        title: 'Legacy Draft',
        body: '---\nstatus: draft\n---\n\nStill importable\n',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ]);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'inbox', '--json'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    const parsed = JSON.parse(out.join('\n')) as InboxResult;
    expect(parsed.issues[0]).toMatchObject({
      issueNumber: 8,
      slug: '8-legacy-draft',
      state: 'ready',
    });
    expect(parsed.issues[0]).not.toHaveProperty('status');
  });

  it('prints a summary table without --json', async () => {
    const root = makeRepo();
    const forge = makeForge([
      {
        number: 7,
        url: 'https://github.com/acme/app/issues/7',
        title: 'Sample',
        body: 'Do work',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ]);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'inbox'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    const text = out.join('\n');
    expect(text).toContain('#7');
    expect(text).toContain('7-sample');
    expect(text).toContain('ready');
  });
});

describe('genba orders import', () => {
  it('resolves #N dependencies and passes activeIssueNumbers on full sync', async () => {
    const root = makeRepo();
    const forge = makeForge([
      {
        number: 10,
        url: 'https://github.com/acme/app/issues/10',
        title: 'Parent',
        body: 'Base task',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
      {
        number: 11,
        url: 'https://github.com/acme/app/issues/11',
        title: 'Child',
        body: '---\ndepends_on: "#10"\n---\nFollow-up',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ]);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'import', '--json'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    const importReq = daemon.requests.find(
      (req) => req.method === 'POST' && req.path === '/orders/import',
    );
    expect(importReq?.body).toMatchObject({
      activeIssueNumbers: [10, 11],
      orders: [
        expect.objectContaining({ issueNumber: 10, slug: '10-parent' }),
        expect.objectContaining({
          issueNumber: 11,
          slug: '11-child',
          parentSlug: '10-parent',
        }),
      ],
    });
  });

  it('imports specified issue numbers without activeIssueNumbers', async () => {
    const root = makeRepo();
    const forge = makeForge([
      {
        number: 15,
        url: 'https://github.com/acme/app/issues/15',
        title: 'Targeted',
        body: 'Only this issue',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ]);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'import', '#15'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    const importReq = daemon.requests.find(
      (req) => req.method === 'POST' && req.path === '/orders/import',
    );
    expect(importReq?.body).not.toHaveProperty('activeIssueNumbers');
    expect(daemon.imported).toHaveLength(1);
    expect(daemon.imported[0]?.issueNumber).toBe(15);
  });
});

describe('genba orders create', () => {
  it('creates a forge issue with order label and YAML frontmatter and imports it', async () => {
    const root = makeRepo();
    const forge = makeForge([]);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      [
        'order',
        'create',
        '--title',
        'Ship Issues',
        '--slug',
        'ship-issues',
        '--line',
        'fast',
        '--priority',
        'high',
        '--type',
        'feat',
        '--body',
        'Do it',
        '--import',
        '--json',
      ],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(forge.createIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Ship Issues',
        labels: [expect.objectContaining({ name: 'genba:order' })],
      }),
    );
    const parsed = JSON.parse(out.join('\n')) as {
      issueNumber: number;
      issueUrl: string;
      slug: string;
      imported: number;
    };
    expect(parsed).toMatchObject({
      issueNumber: 99,
      issueUrl: 'https://github.com/acme/app/issues/99',
      slug: 'ship-issues',
      imported: 1,
    });
    expect(parsed).not.toHaveProperty('status');
    const createdBody = (forge.createIssue as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0]?.body as string;
    expect(createdBody).not.toContain('status:');
  });

  it.each([
    [['order', 'create'], '--title is required'],
    [
      ['order', 'create', '--title', 'Bad', '--slug', 'BAD_SLUG'],
      'invalid slug',
    ],
    [
      ['order', 'create', '--title', 'Bad', '--line', 'missing-line'],
      'unknown line',
    ],
    [
      ['order', 'create', '--title', 'Bad', '--priority', 'urgent'],
      'invalid priority',
    ],
    [['order', 'create', '--title', 'Bad', '--type', 'story'], 'invalid type'],
    [
      ['order', 'create', '--title', 'Bad', '--parent', 'BAD_PARENT'],
      'invalid parent',
    ],
    [
      ['order', 'create', '--title', 'Bad', '--body', 'text', '--body-stdin'],
      '--body cannot be combined with --body-stdin',
    ],
    [
      ['order', 'create', '--title', 'Bad', '--input', '{"key":"value"}'],
      '--input requires --import',
    ],
    [
      ['order', 'create', '--title', 'Bad', '--input', 'not-json', '--import'],
      'invalid --input JSON',
    ],
    [
      ['order', 'create', '--title', 'Bad', '--input', '["a"]', '--import'],
      'must be a JSON object',
    ],
  ])('rejects invalid create input %j', async (argv, expectedError) => {
    const root = makeRepo();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(argv, makeDeps(root, out, err));

    expect(code).toBe(EXIT.refused);
    expect(err.join('\n')).toContain(expectedError);
  });

  it('persists --input JSON on import and exposes it via order show --json', async () => {
    const root = makeRepo();
    const forge = makeForge([]);
    daemon.running = true;
    const createOut: string[] = [];
    const createErr: string[] = [];

    const createCode = await runCli(
      [
        'order',
        'create',
        '--title',
        'Parameterized Order',
        '--slug',
        'param-order',
        '--input',
        '{"key":"value"}',
        '--import',
        '--json',
      ],
      makeDeps(root, createOut, createErr, forge),
    );

    expect(createCode).toBe(EXIT.ok);
    expect(createErr).toEqual([]);
    expect(JSON.parse(createOut.join('\n'))).toMatchObject({
      slug: 'param-order',
      inputJson: { key: 'value' },
      imported: 1,
    });
    expect(daemon.imported[0]).toMatchObject({
      slug: 'param-order',
      inputJson: { key: 'value' },
    });

    const showOut: string[] = [];
    const showErr: string[] = [];
    const showCode = await runCli(
      ['order', 'show', 'param-order', '--json'],
      makeDeps(root, showOut, showErr, forge),
    );

    expect(showCode).toBe(EXIT.ok);
    expect(showErr).toEqual([]);
    expect(JSON.parse(showOut.join('\n')).order.inputJson).toEqual({
      key: 'value',
    });
  });
});

describe('genba run', () => {
  it('accepts #N issue target and submits it to the daemon', async () => {
    const root = makeRepo();
    const forge = makeForge([
      {
        number: 42,
        url: 'https://github.com/acme/app/issues/42',
        title: 'Run Issue',
        body: 'Execute me',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ]);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'run', '#42'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    expect(daemon.imported).toHaveLength(1);
    expect(daemon.imported[0]?.issueNumber).toBe(42);
    expect(out.join('\n')).toContain('42-run-issue: delivered');
  });

  it('submits --no-deliver runs to the daemon with runOptions.deliver=false', async () => {
    const root = makeRepo();
    const forge = makeForge([
      {
        number: 43,
        url: 'https://github.com/org/repo/issues/43',
        title: 'Eval issue',
        body: 'Evaluate locally',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ]);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'run', '#43', '--no-deliver'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    expect(daemon.imported).toHaveLength(1);
    expect(daemon.imported[0]).toMatchObject({
      issueNumber: 43,
      runOptions: { deliver: false },
    });
  });

  it('rejects a local .md path for order run', async () => {
    const root = makeRepo();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'run', 'orders/local.md'],
      makeDeps(root, out, err),
    );

    expect(code).toBe(EXIT.refused);
    expect(err.join('\n')).toContain('issue number');
  });

  it('resolves projectId in submitAndFollowOrder when caller omits it', async () => {
    const root = makeRepo();
    const out: string[] = [];
    const err: string[] = [];

    const code = await submitAndFollowOrder(
      makeDeps(root, out, err),
      {
        slug: 'consolidate-memory-20261231-132855',
        title: 'Consolidate repo memory',
        body: 'Consolidate',
        line: 'memory-consolidate',
        type: 'docs',
        priority: 'medium',
        parentSlug: null,
        planId: null,
      },
      { deliver: true },
    );

    expect(code).toBe(EXIT.ok);
    const importRequest = daemon.requests.find(
      (req) => req.method === 'POST' && req.path === '/orders/import',
    );
    expect(importRequest?.body).toMatchObject({ projectId: 'proj-demo' });
  });
});

describe('genba order close', () => {
  it('closes an open issue with #N and returns JSON when --json is set', async () => {
    const root = makeRepo();
    const forge = makeForge([
      {
        number: 42,
        url: 'https://github.com/acme/app/issues/42',
        title: 'Close me',
        body: 'Body',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ]);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'close', '#42', '--json'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(forge.closeIssue).toHaveBeenCalledWith(root, 42);
    expect(JSON.parse(out.join('\n'))).toEqual({
      issueNumber: 42,
      closed: true,
      url: 'https://github.com/acme/app/issues/42',
    });
  });

  it('closes an open issue with plain number and prints human output', async () => {
    const root = makeRepo();
    const forge = makeForge([
      {
        number: 42,
        url: 'https://github.com/acme/app/issues/42',
        title: 'Close me',
        body: 'Body',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ]);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'close', '42'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(forge.closeIssue).toHaveBeenCalledWith(root, 42);
    expect(out.join('\n')).toBe(
      'closed #42 https://github.com/acme/app/issues/42',
    );
  });

  it('handles an already closed issue cleanly without calling closeIssue', async () => {
    const root = makeRepo();
    const forge = makeForge([
      {
        number: 42,
        url: 'https://github.com/acme/app/issues/42',
        title: 'Already closed',
        body: 'Body',
        state: 'closed',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ]);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'close', '42', '--json'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(forge.closeIssue).not.toHaveBeenCalled();
    expect(JSON.parse(out.join('\n'))).toEqual({
      issueNumber: 42,
      closed: true,
      url: 'https://github.com/acme/app/issues/42',
      alreadyClosed: true,
    });
  });

  it('rejects invalid issue numbers', async () => {
    const root = makeRepo();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'close', 'not-a-number'],
      makeDeps(root, out, err),
    );

    expect(code).toBe(EXIT.refused);
    expect(err.join('\n')).toContain('invalid issue number');
  });
});
