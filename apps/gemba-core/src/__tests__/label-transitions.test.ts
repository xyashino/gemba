import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ForgeIssue, ForgePort } from '@repo/cell/ports/forge.port';
import type { OrderStatus } from '@repo/contracts/enums';
import type { Incident } from '@repo/contracts/incidents.contract';
import type { WorkOrder } from '@repo/contracts/orders.contract';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import { CLI_TOKEN_FILE } from '@repo/line/runtime-paths';
import { hostStateDirOf } from '@repo/line/state-dir';
import { runIncidentResolve } from '../cli/commands/incidents.ts';
import { runPrClose } from '../cli/commands/pr.ts';
import { runSync } from '../cli/commands/sync.ts';
import type { CliDeps } from '../cli/context.ts';
import { reconcileStaleRunningLabels } from '../cli/services/issue-labels.ts';
import { EXIT } from '../domain/exit-codes.ts';

const TOKEN = 'cli-token';
const tempDirs: string[] = [];
const servers: Server[] = [];

const makeRepo = (syncStatusLabels = true): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gemba-labels-')));
  tempDirs.push(dir);
  spawnSync('git', ['init', '-q'], { cwd: dir });
  mkdirSync(join(dir, '.genba'), { recursive: true });
  writeFileSync(
    join(dir, '.genba/config.json'),
    JSON.stringify({
      project: 'demo',
      orders: { syncStatusLabels },
    }),
  );
  vi.stubEnv('XDG_STATE_HOME', join(dir, '.state'));
  vi.stubEnv('GC_HOST_NAME', 'vps-a');
  mkdirSync(hostStateDirOf(), { recursive: true });
  writeFileSync(join(hostStateDirOf(), CLI_TOKEN_FILE), TOKEN);
  return dir;
};

const orderOf = (
  slug: string,
  status: OrderStatus,
  overrides: Partial<WorkOrder> = {},
): WorkOrder => ({
  id: `ord-${slug}`,
  projectId: 'default',
  slug,
  title: `Task ${slug}`,
  body: 'body',
  line: 'standard',
  type: null,
  priority: 'medium',
  status,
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
  createdAt: '2026-12-31T10:00:00.000Z',
  updatedAt: '2026-12-31T10:00:00.000Z',
  startedAt: null,
  deliveredAt: null,
  mergedAt: null,
  runOptions: null,
  ...overrides,
});

const incidentOf = (
  id: string,
  orderId: string,
  resolution: Incident['resolution'] = null,
): Incident => ({
  id,
  projectId: 'default',
  orderId,
  stepId: 'build',
  reason: 'operator_blocked',
  triageOwner: 'supervisor',
  summary: 'blocked on test',
  diagnosis: null,
  issueUrl: null,
  draftPrUrl: null,
  resolution,
  createdAt: '2026-12-31T10:00:00.000Z',
  resolvedAt: resolution === null ? null : '2026-12-31T10:05:00.000Z',
});

const issueOf = (
  number: number,
  labels: string[],
  state: 'open' | 'closed' = 'open',
): ForgeIssue => ({
  number,
  url: `https://github.com/org/repo/issues/${number}`,
  title: `Issue #${number}`,
  body: 'body',
  state,
  labels,
  updatedAt: '2026-12-31T10:00:00.000Z',
});

const readBody = async (request: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text.length === 0 ? undefined : JSON.parse(text);
};

const startDaemon = async (
  repo: string,
  orders: WorkOrder[],
  incidents: Incident[] = [],
): Promise<number> => {
  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/api/v1/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            code: 200,
            host: 'vps-a',
            version: '0.1.0',
            projectsCount: 1,
            pid: 1,
            eventSeq: 0,
            desired: 0,
            crashLoop: false,
            cells: [],
          }),
        );
        return;
      }
      if (url.pathname === '/api/v1/projects') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            code: 200,
            items: [
              {
                id: 'default',
                name: 'demo',
                adapter: 'git-forge',
                rootPath: repo,
                createdAt: '2026-12-31T10:00:00.000Z',
              },
            ],
            nextCursor: null,
          }),
        );
        return;
      }
      if (url.pathname === '/api/v1/orders' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            code: 200,
            items: orders.map((order) => ({ ...order, waitingOn: null })),
            nextCursor: null,
          }),
        );
        return;
      }
      if (
        url.pathname.startsWith('/api/v1/orders/') &&
        url.pathname !== '/api/v1/orders/sync-prs' &&
        req.method === 'GET'
      ) {
        const key = decodeURIComponent(
          url.pathname.slice('/api/v1/orders/'.length),
        );
        const order = orders.find((o) => o.slug === key || o.id === key);
        if (order === undefined) {
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ code: 404, error: 'not_found' }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            code: 200,
            order,
            waitingOn: null,
            steps: [],
            jobs: [],
            evidences: [],
            incidents: [],
          }),
        );
        return;
      }
      if (url.pathname === '/api/v1/orders/sync-prs' && req.method === 'POST') {
        const payload = (await readBody(req)) as {
          updates: { slug: string; outcome: 'merged' | 'closed' }[];
        };
        const updated: { slug: string; status: OrderStatus }[] = [];
        for (const item of payload.updates) {
          const order = orders.find((o) => o.slug === item.slug);
          if (order !== undefined) {
            order.status = item.outcome;
            updated.push({ slug: order.slug, status: item.outcome });
          }
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 200, updated, skipped: [] }));
        return;
      }
      if (
        url.pathname.startsWith('/api/v1/incidents/') &&
        url.pathname.endsWith('/resolve') &&
        req.method === 'POST'
      ) {
        const id = decodeURIComponent(
          url.pathname.slice('/api/v1/incidents/'.length, -'/resolve'.length),
        );
        const payload = (await readBody(req)) as {
          resolution: Incident['resolution'];
        };
        const incident = incidents.find((i) => i.id === id);
        if (incident === undefined) {
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ code: 404, error: 'not_found' }));
          return;
        }
        incident.resolution = payload.resolution;
        incident.resolvedAt = '2026-12-31T10:05:00.000Z';
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 200, incident }));
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code: 404, error: 'not_found' }));
    })();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return port;
};

type SetIssueLabelsInput = Parameters<ForgePort['setIssueLabels']>[0];

const makeDeps = (
  repo: string,
  port: number,
  options: {
    issues?: Map<number, ForgeIssue>;
    prStates?: Map<number, 'open' | 'closed' | 'merged'>;
    setLabelsError?: Error;
    releaseLockError?: Error;
  } = {},
) => {
  const out: string[] = [];
  const err: string[] = [];
  const setLabelCalls: SetIssueLabelsInput[] = [];
  const getIssueCalls: number[] = [];
  const releaseLockCalls: string[] = [];

  const forge: ForgePort = {
    publishPr: vi.fn(),
    upsertAndonIssue: vi.fn(),
    listIssues: async () => [],
    createIssue: async () => {
      throw new Error('not used');
    },
    closeIssue: async () => {
      throw new Error('not used');
    },
    commentIssue: async () => {
      throw new Error('not used');
    },
    checkAuth: async () => true,
    getPrStatus: async () => {
      throw new Error('not used');
    },
    listPrs: async () => [],
    setPrDraft: async () => {
      throw new Error('not used');
    },
    getPrDetails: async () => {
      throw new Error('not used');
    },
    mergePr: async () => {
      throw new Error('not used');
    },
    getPrChecks: async () => [],
    closePr: async () => undefined,
    getPrInfo: async (_cwd: string, prNumber: number) => ({
      number: prNumber,
      url: `https://github.com/org/repo/pull/${prNumber}`,
      state: options.prStates?.get(prNumber) ?? 'closed',
      headBranch: `feat/pr-${prNumber}`,
      baseBranch: 'main',
      headSha: 'abc123',
      mergeable: 'unknown',
    }),
    getIssue: async (_cwd: string, issueNumber: number) => {
      getIssueCalls.push(issueNumber);
      const found = options.issues?.get(issueNumber);
      if (found === undefined) {
        throw new Error(`issue #${issueNumber} not found`);
      }
      return found;
    },
    setIssueLabels: async (input: SetIssueLabelsInput) => {
      if (options.setLabelsError !== undefined) throw options.setLabelsError;
      setLabelCalls.push(input);
      return [];
    },
  };

  const deps: CliDeps = {
    cwd: repo,
    port,
    selfCommand: ['gc'],
    buildCommit: null,
    sourceDir: null,
    binaryPath: process.execPath,
    catalog: {} as CliDeps['catalog'],
    out: (line: string) => out.push(line),
    err: (line: string) => err.push(line),
    process: createProcessAdapter(),
    git: {
      releaseRemoteLock: async (_cwd: string, refName: string) => {
        if (options.releaseLockError !== undefined) {
          throw options.releaseLockError;
        }
        releaseLockCalls.push(refName);
      },
    } as CliDeps['git'],
    forgeOf: () => forge,
  };

  return { deps, out, err, setLabelCalls, getIssueCalls, releaseLockCalls };
};

beforeEach(() => {
  vi.unstubAllEnvs();
});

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
  vi.unstubAllEnvs();
});

describe('pr close label transitions', () => {
  it('strips delivered and host labels and releases lock on open issue', async () => {
    const repo = makeRepo(true);
    const port = await startDaemon(repo, [
      orderOf('task-1', 'delivered', { prNumber: 12, issueNumber: 42 }),
    ]);
    const harness = makeDeps(repo, port, {
      issues: new Map([
        [
          42,
          issueOf(42, [
            'genba:order',
            'genba:delivered',
            'genba:host:vps-a',
            'genba:plan:p1',
          ]),
        ],
      ]),
    });

    const code = await runPrClose(harness.deps, 'task-1', { json: false });

    expect(code).toBe(EXIT.ok);
    expect(harness.releaseLockCalls).toEqual(['refs/genba/locks/order-42']);
    expect(harness.setLabelCalls).toEqual([
      {
        cwd: repo,
        issueNumber: 42,
        remove: ['genba:delivered', 'genba:host:vps-a'],
      },
    ]);
    expect(harness.err).toEqual([]);
  });

  it('skips per-order lock release for plan-scoped orders', async () => {
    const repo = makeRepo(true);
    const port = await startDaemon(repo, [
      orderOf('plan-task', 'delivered', {
        prNumber: 15,
        issueNumber: 45,
        planId: 'plan-alpha',
      }),
    ]);
    const harness = makeDeps(repo, port, {
      issues: new Map([
        [
          45,
          issueOf(45, ['genba:order', 'genba:delivered', 'genba:host:vps-a']),
        ],
      ]),
    });

    const code = await runPrClose(harness.deps, 'plan-task', { json: false });

    expect(code).toBe(EXIT.ok);
    expect(harness.releaseLockCalls).toEqual([]);
    expect(harness.setLabelCalls).toHaveLength(1);
  });

  it('warns without failing when forge label cleanup errors', async () => {
    const repo = makeRepo(true);
    const port = await startDaemon(repo, [
      orderOf('task-err', 'delivered', { prNumber: 19, issueNumber: 49 }),
    ]);
    const harness = makeDeps(repo, port, {
      issues: new Map([
        [49, issueOf(49, ['genba:delivered', 'genba:host:vps-a'])],
      ]),
      setLabelsError: new Error('rate limited'),
    });

    const code = await runPrClose(harness.deps, 'task-err', { json: false });

    expect(code).toBe(EXIT.ok);
    expect(harness.err).toEqual([
      'warning: failed to remove labels from #49: rate limited',
    ]);
  });

  it('skips forge label calls when syncStatusLabels is false', async () => {
    const repo = makeRepo(false);
    const port = await startDaemon(repo, [
      orderOf('task-nosync', 'delivered', { prNumber: 20, issueNumber: 50 }),
    ]);
    const harness = makeDeps(repo, port, {
      issues: new Map([
        [50, issueOf(50, ['genba:delivered', 'genba:host:vps-a'])],
      ]),
    });

    const code = await runPrClose(harness.deps, 'task-nosync', { json: false });

    expect(code).toBe(EXIT.ok);
    expect(harness.getIssueCalls).toEqual([]);
    expect(harness.setLabelCalls).toEqual([]);
    expect(harness.releaseLockCalls).toEqual(['refs/genba/locks/order-50']);
  });
});

describe('pr sync label transitions', () => {
  it('cleans closed PR issues and leaves merged PR issues untouched', async () => {
    const repo = makeRepo(true);
    const port = await startDaemon(repo, [
      orderOf('closed-ord', 'delivered', { prNumber: 101, issueNumber: 61 }),
      orderOf('merged-ord', 'delivered', { prNumber: 102, issueNumber: 62 }),
      orderOf('unlinked-ord', 'delivered', {
        prNumber: 103,
        issueNumber: null,
      }),
    ]);
    const harness = makeDeps(repo, port, {
      prStates: new Map([
        [101, 'closed'],
        [102, 'merged'],
        [103, 'closed'],
      ]),
      issues: new Map([
        [
          61,
          issueOf(61, ['genba:order', 'genba:delivered', 'genba:host:vps-a']),
        ],
        [
          62,
          issueOf(62, ['genba:order', 'genba:delivered', 'genba:host:vps-a']),
        ],
      ]),
    });

    const code = await runSync(harness.deps, { json: false });

    expect(code).toBe(EXIT.ok);
    expect(harness.getIssueCalls).toEqual([61]);
    expect(harness.releaseLockCalls).toEqual(['refs/genba/locks/order-61']);
    expect(harness.setLabelCalls).toEqual([
      {
        cwd: repo,
        issueNumber: 61,
        remove: ['genba:delivered', 'genba:host:vps-a'],
      },
    ]);
    expect(harness.err).toEqual([]);
  });

  it('skips label cleanup when linked issue is already closed', async () => {
    const repo = makeRepo(true);
    const port = await startDaemon(repo, [
      orderOf('closed-iss', 'delivered', { prNumber: 104, issueNumber: 64 }),
    ]);
    const harness = makeDeps(repo, port, {
      prStates: new Map([[104, 'closed']]),
      issues: new Map([
        [64, issueOf(64, ['genba:delivered', 'genba:host:vps-a'], 'closed')],
      ]),
    });

    const code = await runSync(harness.deps, { json: false });

    expect(code).toBe(EXIT.ok);
    expect(harness.setLabelCalls).toEqual([]);
    expect(harness.releaseLockCalls).toEqual([]);
  });
});

describe('incident resolve label transitions', () => {
  it('transitions issue back to queued on retry_step and restart_from_scratch', async () => {
    const repo = makeRepo(true);
    const order = orderOf('blk-1', 'blocked', { issueNumber: 71 });
    const port = await startDaemon(
      repo,
      [order],
      [incidentOf('inc-1', order.id), incidentOf('inc-2', order.id)],
    );
    const harness = makeDeps(repo, port, {
      issues: new Map([
        [71, issueOf(71, ['genba:order', 'genba:blocked', 'genba:host:vps-a'])],
      ]),
    });

    expect(
      await runIncidentResolve(harness.deps, 'inc-1', 'retry_step', {}),
    ).toBe(EXIT.ok);
    expect(
      await runIncidentResolve(
        harness.deps,
        'inc-2',
        'restart_from_scratch',
        {},
      ),
    ).toBe(EXIT.ok);

    expect(harness.setLabelCalls).toEqual([
      {
        cwd: repo,
        issueNumber: 71,
        add: [
          {
            name: 'genba:queued',
            color: 'FBCA04',
            description: 'Genba queued this order on a host',
          },
        ],
        remove: ['genba:blocked'],
      },
      {
        cwd: repo,
        issueNumber: 71,
        add: [
          {
            name: 'genba:queued',
            color: 'FBCA04',
            description: 'Genba queued this order on a host',
          },
        ],
        remove: ['genba:blocked'],
      },
    ]);
  });

  it('releases lock and removes active and host labels on cancel', async () => {
    const repo = makeRepo(true);
    const order = orderOf('blk-cancel', 'blocked', { issueNumber: 72 });
    const port = await startDaemon(
      repo,
      [order],
      [incidentOf('inc-cancel', order.id)],
    );
    const harness = makeDeps(repo, port, {
      issues: new Map([
        [
          72,
          issueOf(72, [
            'genba:order',
            'genba:blocked',
            'genba:host:vps-a',
            'genba:plan:p2',
          ]),
        ],
      ]),
    });

    const code = await runIncidentResolve(
      harness.deps,
      'inc-cancel',
      'cancel',
      {},
    );

    expect(code).toBe(EXIT.ok);
    expect(harness.releaseLockCalls).toEqual(['refs/genba/locks/order-72']);
    expect(harness.setLabelCalls).toEqual([
      {
        cwd: repo,
        issueNumber: 72,
        remove: ['genba:blocked', 'genba:host:vps-a'],
      },
    ]);
  });

  it('skips forge label mutations on escalate and when syncStatusLabels is false', async () => {
    const repo = makeRepo(false);
    const order = orderOf('blk-esc', 'blocked', { issueNumber: 73 });
    const port = await startDaemon(
      repo,
      [order],
      [incidentOf('inc-esc', order.id), incidentOf('inc-nosync', order.id)],
    );
    const harness = makeDeps(repo, port, {
      issues: new Map([
        [73, issueOf(73, ['genba:blocked', 'genba:host:vps-a'])],
      ]),
    });

    expect(
      await runIncidentResolve(harness.deps, 'inc-esc', 'escalate', {}),
    ).toBe(EXIT.ok);
    expect(
      await runIncidentResolve(harness.deps, 'inc-nosync', 'retry_step', {}),
    ).toBe(EXIT.ok);
    expect(harness.getIssueCalls).toEqual([]);
    expect(harness.setLabelCalls).toEqual([]);
  });
});

describe('reconcileStaleRunningLabels', () => {
  it('reconciles stale running labels owned by currentHost only', async () => {
    const calls: SetIssueLabelsInput[] = [];
    const warnings = await reconcileStaleRunningLabels({
      cwd: '/repo',
      host: 'vps-a',
      syncStatusLabels: true,
      orders: [
        { status: 'queued', issueNumber: 81, planId: null },
        { status: 'blocked', issueNumber: 82, planId: null },
        { status: 'queued', issueNumber: 83, planId: null },
        { status: 'running', issueNumber: 84, planId: null },
      ],
      rawIssues: [
        issueOf(81, ['genba:running', 'genba:host:vps-a']),
        issueOf(82, ['genba:running', 'genba:host:vps-a']),
        issueOf(83, ['genba:running', 'genba:host:vps-b']),
        issueOf(84, ['genba:running', 'genba:host:vps-a']),
      ],
      forge: {
        setIssueLabels: async (input) => {
          calls.push(input);
          return [];
        },
      },
    });

    expect(warnings).toEqual([]);
    expect(calls).toEqual([
      {
        cwd: '/repo',
        issueNumber: 81,
        add: [
          {
            name: 'genba:queued',
            color: 'FBCA04',
            description: 'Genba queued this order on a host',
          },
        ],
        remove: ['genba:running'],
      },
      {
        cwd: '/repo',
        issueNumber: 82,
        add: [
          {
            name: 'genba:blocked',
            color: 'D93F0B',
            description: 'Genba is blocked and waiting for a human',
          },
        ],
        remove: ['genba:running'],
      },
    ]);
  });

  it('no-ops when syncStatusLabels is false and returns warning on forge failure', async () => {
    const skipped = await reconcileStaleRunningLabels({
      cwd: '/repo',
      host: 'vps-a',
      syncStatusLabels: false,
      orders: [{ status: 'queued', issueNumber: 90, planId: null }],
      rawIssues: [issueOf(90, ['genba:running', 'genba:host:vps-a'])],
      forge: {
        setIssueLabels: async () => {
          throw new Error('should not be called');
        },
      },
    });
    expect(skipped).toEqual([]);

    const warnings = await reconcileStaleRunningLabels({
      cwd: '/repo',
      host: 'vps-a',
      syncStatusLabels: true,
      orders: [{ status: 'queued', issueNumber: 91, planId: null }],
      rawIssues: [issueOf(91, ['genba:running', 'genba:host:vps-a'])],
      forge: {
        setIssueLabels: async () => {
          throw new Error('network down');
        },
      },
    });
    expect(warnings).toEqual([
      'issue #91 stale running label reconcile failed: network down',
    ]);
  });
});
