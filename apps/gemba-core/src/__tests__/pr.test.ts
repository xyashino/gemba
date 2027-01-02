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
import type { PrCheck } from '@repo/cell/domain/ci';
import type {
  ForgePort,
  ForgePrSummary,
  ListPrsOptions,
  PrCloseOptions,
  PrDetails,
  PrMergeOptions,
} from '@repo/cell/ports/forge.port';
import type { OrderStatus } from '@repo/contracts/enums';
import type { WorkOrder } from '@repo/contracts/orders.contract';
import type { Project } from '@repo/contracts/projects.contract';
import { CLI_TOKEN_FILE } from '@repo/line/runtime-paths';
import { hostStateDirOf } from '@repo/line/state-dir';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import type { CliDeps } from '../cli/context.ts';
import { runCli } from '../cli/main.ts';
import { EXIT } from '../domain/exit-codes.ts';

const TOKEN = 'cli-token';
const tempDirs: string[] = [];
const servers: Server[] = [];

type DaemonOptions = {
  orders?: WorkOrder[];
  projects?: Project[];
  syncStatus?: number;
};

type MergeCall = {
  cwd: string;
  prNumber: number;
  options?: PrMergeOptions;
};

type ListPrsCall = {
  cwd: string;
  options?: ListPrsOptions;
};

type ClosePrCall = {
  cwd: string;
  prNumber: number;
  options?: PrCloseOptions;
};

type DraftPrCall = {
  cwd: string;
  prNumber: number;
  isDraft: boolean;
};

const makeRepo = (baseBranch?: string): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'genba-pr-')));
  tempDirs.push(dir);
  mkdirSync(join(dir, '.genba'), { recursive: true });
  writeFileSync(
    join(dir, '.genba/config.json'),
    JSON.stringify({
      project: 'demo',
      ...(baseBranch === undefined ? {} : { git: { baseBranch } }),
    }),
  );
  vi.stubEnv('XDG_STATE_HOME', join(dir, '.state'));
  mkdirSync(hostStateDirOf(), { recursive: true });
  writeFileSync(join(hostStateDirOf(), CLI_TOKEN_FILE), TOKEN);
  return dir;
};

const orderOf = (
  slug: string,
  status: OrderStatus,
  prNumber: number | null,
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
  prUrl:
    prNumber === null ? null : `https://github.com/org/repo/pull/${prNumber}`,
  prNumber,
  externalRef: null,
  inputJson: null,
  artifactJson: null,
  resetWorkspace: false,
  prOutcome: prNumber === null ? null : 'open',
  createdAt: '2026-11-30T10:00:00.000Z',
  updatedAt: '2026-11-30T10:00:00.000Z',
  startedAt: null,
  deliveredAt: null,
  mergedAt: null,
  runOptions: null,
});

const prSummaryOf = (
  overrides: Partial<ForgePrSummary> = {},
): ForgePrSummary => ({
  number: 42,
  url: 'https://github.com/org/repo/pull/42',
  title: 'feat(cli): add pr commands',
  state: 'open',
  isDraft: false,
  mergeable: 'mergeable',
  headBranch: 'feat/pr-commands',
  baseBranch: 'main',
  updatedAt: '2026-12-31T10:00:00.000Z',
  ...overrides,
});

const prDetailsOf = (overrides: Partial<PrDetails> = {}): PrDetails => ({
  number: 42,
  url: 'https://github.com/org/repo/pull/42',
  title: 'feat(cli): add pr commands',
  body: 'PR body',
  state: 'open',
  isDraft: false,
  mergeable: 'mergeable',
  headBranch: 'feat/pr-commands',
  baseBranch: 'main',
  additions: 12,
  deletions: 3,
  files: [
    {
      path: 'apps/gemba-core/src/cli/commands/pr.ts',
      additions: 12,
      deletions: 3,
    },
  ],
  diff: 'diff --git a/a b/a',
  diffTruncated: false,
  ...overrides,
});

const bodyOf = async (request: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text.length === 0 ? undefined : JSON.parse(text);
};

const startDaemon = async (
  repo: string,
  { orders = [], projects = [], syncStatus = 200 }: DaemonOptions = {},
): Promise<{ port: number; posted: unknown[] }> => {
  const posted: unknown[] = [];
  const server = createServer(async (request, response) => {
    const path = request.url ?? '';
    const reply = (status: number, json: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(json));
    };
    if (path === '/api/v1/health') {
      return reply(200, {
        code: 200,
        host: 'test-host',
        version: '0.1.0',
        projectsCount: 1,
        pid: 1,
        eventSeq: 0,
        desired: 0,
        crashLoop: false,
        cells: [],
      });
    }
    if (path === '/api/v1/projects' && request.method === 'GET') {
      return reply(200, { code: 200, items: projects });
    }
    if (
      (path === '/api/v1/orders' || path.startsWith('/api/v1/orders?')) &&
      request.method === 'GET'
    ) {
      return reply(200, {
        code: 200,
        items: orders.map((order) => ({ ...order, waitingOn: null })),
        nextCursor: null,
      });
    }
    const orderMatch = /^\/api\/v1\/orders\/([^/]+)$/.exec(path);
    if (orderMatch !== null && request.method === 'GET') {
      const slug = decodeURIComponent(orderMatch[1]!);
      const order = orders.find((item) => item.slug === slug);
      if (order === undefined) {
        return reply(404, {
          type: 'not_found',
          message: `order ${slug} not found`,
        });
      }
      return reply(200, {
        code: 200,
        order,
        waitingOn: null,
        steps: [],
        jobs: [],
      });
    }
    if (path === '/api/v1/orders/sync-prs' && request.method === 'POST') {
      const body = (await bodyOf(request)) as {
        updates: { slug: string; outcome: 'merged' | 'closed' }[];
      };
      posted.push(body);
      if (syncStatus !== 200) {
        return reply(syncStatus, {
          type: 'internal_error',
          message: 'database locked',
        });
      }
      return reply(200, {
        code: 200,
        updated: body.updates.map(({ slug, outcome }) => ({
          slug,
          status: outcome,
        })),
        skipped: [],
      });
    }
    return reply(404, { type: 'not_found', message: 'no route' });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: (server.address() as AddressInfo).port, posted };
};

const forgeWith = (
  options: {
    prs?: ForgePrSummary[];
    details?: PrDetails;
    checks?: PrCheck[] | Error;
    listCalls?: ListPrsCall[];
    closeCalls?: ClosePrCall[];
    draftCalls?: DraftPrCall[];
    mergeCalls?: MergeCall[];
  } = {},
): ForgePort => ({
  publishPr: async () => {
    throw new Error('not used');
  },
  upsertAndonIssue: async () => {
    throw new Error('not used');
  },
  listIssues: async () => {
    throw new Error('not used');
  },
  getIssue: async () => {
    throw new Error('not used');
  },
  createIssue: async () => {
    throw new Error('not used');
  },
  closeIssue: async () => {
    throw new Error('not used');
  },
  commentIssue: async () => {
    throw new Error('not used');
  },
  setIssueLabels: async () => {
    throw new Error('not used');
  },
  listPrs: async (cwd, listOptions) => {
    options.listCalls?.push({ cwd, options: listOptions });
    return options.prs ?? [];
  },
  closePr: async (cwd, prNumber, closeOptions) => {
    options.closeCalls?.push({ cwd, prNumber, options: closeOptions });
  },
  setPrDraft: async (cwd, prNumber, isDraft) => {
    options.draftCalls?.push({ cwd, prNumber, isDraft });
  },
  getPrStatus: async () => 'open',
  getPrInfo: async () => {
    throw new Error('not used');
  },
  getPrDetails: async () => options.details ?? prDetailsOf(),
  mergePr: async (cwd, prNumber, mergeOptions) => {
    options.mergeCalls?.push({ cwd, prNumber, options: mergeOptions });
  },
  getPrChecks: async () => {
    if (options.checks instanceof Error) throw options.checks;
    return options.checks ?? [{ name: 'ci', outcome: 'passing' }];
  },
  checkAuth: async () => true,
});

const depsOf = (
  repo: string,
  port: number,
  forge: ForgePort,
  out: string[],
  err: string[],
): CliDeps => ({
  cwd: repo,
  port,
  selfCommand: ['genba'],
  buildCommit: null,
  sourceDir: null,
  binaryPath: process.execPath,
  git: {} as CliDeps['git'],
  process: {
    ...createProcessAdapter(),
    run: async (_cmd, args) => ({
      exitCode: 0,
      stdout: args.includes('--git-common-dir')
        ? `${join(repo, '.git')}\n`
        : '',
      stderr: '',
    }),
  },
  catalog: {} as CliDeps['catalog'],
  forgeOf: () => forge,
  out: (line) => out.push(line),
  err: (line) => err.push(line),
});

const closeServers = () =>
  Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise((resolve) => server.close(resolve))),
  );

beforeEach(() => {
  const runtimeDir = realpathSync(
    mkdtempSync(join(tmpdir(), 'genba-runtime-')),
  );
  tempDirs.push(runtimeDir);
  vi.stubEnv('XDG_STATE_HOME', runtimeDir);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await closeServers();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('genba pr view', () => {
  it('prints PR details, summarized CI checks, and evidence files as JSON', async () => {
    const repo = makeRepo();
    const evidenceDir = join(repo, '.evidences', 'cli-pr');
    mkdirSync(join(evidenceDir, 'nested'), { recursive: true });
    writeFileSync(join(evidenceDir, 'demo.webm'), 'video');
    writeFileSync(join(evidenceDir, 'nested', 'shot.png'), 'image');
    const { port } = await startDaemon(repo, {
      orders: [orderOf('cli-pr', 'delivered', 42)],
    });
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'view', 'cli-pr', '--json'],
      depsOf(repo, port, forgeWith(), out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(JSON.parse(out[0]!)).toEqual({
      slug: 'cli-pr',
      pr: prDetailsOf(),
      checks: { state: 'passing', failed: [], error: null },
      evidenceFiles: ['demo.webm', 'nested/shot.png'],
    });
  });

  it('returns empty evidenceFiles when evidence folder is absent', async () => {
    const repo = makeRepo();
    const { port } = await startDaemon(repo, {
      orders: [orderOf('no-evidence', 'delivered', 42)],
    });
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'view', 'no-evidence', '--json'],
      depsOf(repo, port, forgeWith(), out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(out[0]!).evidenceFiles).toEqual([]);
  });

  it('prints a readable text summary for a blocked WIP draft PR', async () => {
    const repo = makeRepo();
    const { port } = await startDaemon(repo, {
      orders: [orderOf('wip-task', 'blocked', 17)],
    });
    const out: string[] = [];
    const err: string[] = [];
    const forge = forgeWith({
      details: prDetailsOf({
        number: 17,
        url: 'https://github.com/org/repo/pull/17',
        title: 'WIP: draft change',
        isDraft: true,
        additions: 5,
        deletions: 1,
        files: [{ path: 'src/a.ts', additions: 5, deletions: 1 }],
      }),
      checks: [{ name: 'lint', outcome: 'failing' }],
    });

    const code = await runCli(
      ['pr', 'view', 'wip-task'],
      depsOf(repo, port, forge, out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(out[0]).toContain('wip-task: PR #17 WIP: draft change');
    expect(out[0]).toContain('url: https://github.com/org/repo/pull/17');
    expect(out[0]).toContain('state: open (draft)');
    expect(out[0]).toContain('ci: failing (lint)');
    expect(out[0]).toContain('files: 1 changed (+5 -1)');
  });

  it('reports unknown CI state when check lookup fails', async () => {
    const repo = makeRepo();
    const { port } = await startDaemon(repo, {
      orders: [orderOf('flaky-ci', 'delivered', 42)],
    });
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'view', 'flaky-ci', '--json'],
      depsOf(
        repo,
        port,
        forgeWith({ checks: new Error('checks unavailable') }),
        out,
        err,
      ),
    );

    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(out[0]!).checks).toEqual({
      state: 'unknown',
      failed: [],
      error: 'checks unavailable',
    });
  });

  it('fails non-zero when order does not exist', async () => {
    const repo = makeRepo();
    const { port } = await startDaemon(repo, { orders: [] });
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'view', 'missing-order'],
      depsOf(repo, port, forgeWith(), out, err),
    );

    expect(code).not.toBe(EXIT.ok);
    expect(err.join('\n')).toContain('not found');
  });

  it('fails non-zero when order has no PR', async () => {
    const repo = makeRepo();
    const { port } = await startDaemon(repo, {
      orders: [orderOf('bare-order', 'queued', null)],
    });
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'view', 'bare-order'],
      depsOf(repo, port, forgeWith(), out, err),
    );

    expect(code).not.toBe(EXIT.ok);
    expect(err.join('\n')).toContain('order bare-order has no PR');
  });

  it('reads PR number from artifactJson when prNumber column is null', async () => {
    const repo = makeRepo();
    const artifactOrder: WorkOrder = {
      ...orderOf('artifact-pr', 'delivered', null),
      artifactJson: {
        kind: 'pr',
        url: 'https://github.com/org/repo/pull/42',
        number: 42,
        outcome: 'open',
      },
    };
    const { port } = await startDaemon(repo, { orders: [artifactOrder] });
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'view', 'artifact-pr', '--json'],
      depsOf(repo, port, forgeWith(), out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(JSON.parse(out[0]!).pr.number).toBe(42);
  });

  it('rejects non-git-forge projects with a clear error', async () => {
    const repo = makeRepo();
    const dirProject: Project = {
      id: 'proj-dir',
      name: 'docs',
      adapter: 'dir',
      rootPath: repo,
      maxCells: 1,
      configJson: null,
      createdAt: '2026-11-30T10:00:00.000Z',
      updatedAt: '2026-11-30T10:00:00.000Z',
    };
    const { port } = await startDaemon(repo, {
      orders: [orderOf('doc-order', 'delivered', 42)],
      projects: [dirProject],
    });
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'view', 'doc-order', '--project', 'docs'],
      depsOf(repo, port, forgeWith(), out, err),
    );

    expect(code).not.toBe(EXIT.ok);
    expect(err.join('\n')).toContain(
      'project docs uses adapter "dir"; PR commands require a git-forge project',
    );
  });
});

describe('genba pr list', () => {
  it('lists PRs enriched with matching order metadata using default base and state', async () => {
    const repo = makeRepo('develop');
    const { port } = await startDaemon(repo, {
      orders: [orderOf('linked-pr', 'delivered', 42)],
    });
    const listCalls: ListPrsCall[] = [];
    const prs = [
      prSummaryOf({ number: 42, baseBranch: 'develop' }),
      prSummaryOf({
        number: 99,
        title: 'external PR',
        baseBranch: 'develop',
        isDraft: true,
      }),
    ];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'list', '--json'],
      depsOf(repo, port, forgeWith({ prs, listCalls }), out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(listCalls).toEqual([
      { cwd: repo, options: { baseBranch: 'develop', state: 'open' } },
    ]);
    expect(JSON.parse(out[0]!)).toEqual([
      {
        ...prs[0],
        orderSlug: 'linked-pr',
        orderStatus: 'delivered',
      },
      {
        ...prs[1],
        orderSlug: null,
        orderStatus: null,
      },
    ]);
  });

  it('forwards --base and --state filters and falls back when daemon is offline', async () => {
    const repo = makeRepo();
    const listCalls: ListPrsCall[] = [];
    const prs = [
      prSummaryOf({ number: 7, state: 'merged', baseBranch: 'rel' }),
    ];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'list', '--base', 'rel', '--state', 'merged', '--json'],
      depsOf(repo, 1, forgeWith({ prs, listCalls }), out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(listCalls).toEqual([
      { cwd: repo, options: { baseBranch: 'rel', state: 'merged' } },
    ]);
    expect(JSON.parse(out[0]!)).toEqual([
      {
        ...prs[0],
        orderSlug: null,
        orderStatus: null,
      },
    ]);
  });

  it('prints empty message in human mode and [] in JSON mode', async () => {
    const repo = makeRepo();
    const outHuman: string[] = [];
    const outJson: string[] = [];
    const err: string[] = [];

    const humanCode = await runCli(
      ['pr', 'list'],
      depsOf(repo, 1, forgeWith({ prs: [] }), outHuman, err),
    );
    const jsonCode = await runCli(
      ['pr', 'list', '--json'],
      depsOf(repo, 1, forgeWith({ prs: [] }), outJson, err),
    );

    expect(humanCode).toBe(EXIT.ok);
    expect(jsonCode).toBe(EXIT.ok);
    expect(outHuman).toEqual(['no PRs found']);
    expect(JSON.parse(outJson[0]!)).toEqual([]);
  });

  it('rejects an invalid --state value before calling forge', async () => {
    const repo = makeRepo();
    const listCalls: ListPrsCall[] = [];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'list', '--state', 'pending'],
      depsOf(repo, 1, forgeWith({ listCalls }), out, err),
    );

    expect(code).not.toBe(EXIT.ok);
    expect(listCalls).toEqual([]);
    expect(err.join('\n')).toContain('invalid --state value "pending"');
  });
});

describe('genba pr view numeric target', () => {
  it.each([['42'], ['#42']])(
    'views PR %s directly without requiring the daemon',
    async (ref) => {
      const repo = makeRepo();
      const out: string[] = [];
      const err: string[] = [];

      const code = await runCli(
        ['pr', 'view', ref, '--json'],
        depsOf(repo, 1, forgeWith(), out, err),
      );

      expect(code).toBe(EXIT.ok);
      expect(err).toEqual([]);
      expect(JSON.parse(out[0]!)).toEqual({
        slug: null,
        pr: prDetailsOf(),
        checks: { state: 'passing', failed: [], error: null },
        evidenceFiles: [],
      });
    },
  );
});

describe('genba pr close', () => {
  it('closes a delivered order PR with --reason and syncs Factory state', async () => {
    const repo = makeRepo();
    const { port, posted } = await startDaemon(repo, {
      orders: [orderOf('done-pr', 'delivered', 42)],
    });
    const closeCalls: ClosePrCall[] = [];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'close', 'done-pr', '--reason', 'superseded', '--json'],
      depsOf(repo, port, forgeWith({ closeCalls }), out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(closeCalls).toEqual([
      { cwd: repo, prNumber: 42, options: { comment: 'superseded' } },
    ]);
    expect(posted).toEqual([
      { updates: [{ slug: 'done-pr', outcome: 'closed' }] },
    ]);
    expect(JSON.parse(out[0]!)).toEqual({
      ref: 'done-pr',
      prNumber: 42,
      slug: 'done-pr',
      reason: 'superseded',
      updated: [{ slug: 'done-pr', status: 'closed' }],
      skipped: [],
    });
  });

  it('closes a non-delivered order PR remotely and skips syncPrs', async () => {
    const repo = makeRepo();
    const { port, posted } = await startDaemon(repo, {
      orders: [orderOf('blocked-pr', 'blocked', 17)],
    });
    const closeCalls: ClosePrCall[] = [];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'close', 'blocked-pr', '--json'],
      depsOf(repo, port, forgeWith({ closeCalls }), out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(closeCalls).toEqual([
      { cwd: repo, prNumber: 17, options: undefined },
    ]);
    expect(posted).toEqual([]);
    expect(JSON.parse(out[0]!)).toEqual({
      ref: 'blocked-pr',
      prNumber: 17,
      slug: 'blocked-pr',
      reason: null,
      updated: [],
      skipped: ['blocked-pr'],
    });
  });

  it('closes an external PR number without requiring the daemon', async () => {
    const repo = makeRepo();
    const closeCalls: ClosePrCall[] = [];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'close', '#88', '--json'],
      depsOf(repo, 1, forgeWith({ closeCalls }), out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(closeCalls).toEqual([
      { cwd: repo, prNumber: 88, options: undefined },
    ]);
    expect(JSON.parse(out[0]!)).toEqual({
      ref: '#88',
      prNumber: 88,
      slug: null,
      reason: null,
      updated: [],
      skipped: [],
    });
  });

  it('exits non-zero with gc pr sync hint when Factory sync fails after remote close', async () => {
    const repo = makeRepo();
    const { port } = await startDaemon(repo, {
      orders: [orderOf('sync-fails', 'delivered', 42)],
      syncStatus: 500,
    });
    const closeCalls: ClosePrCall[] = [];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'close', 'sync-fails'],
      depsOf(repo, port, forgeWith({ closeCalls }), out, err),
    );

    expect(code).not.toBe(EXIT.ok);
    expect(closeCalls).toHaveLength(1);
    expect(err.join('\n')).toContain('PR #42 closed remotely');
    expect(err.join('\n')).toContain('gc pr sync');
  });
});

describe('genba pr draft', () => {
  it('marks a PR as draft by default for an order slug', async () => {
    const repo = makeRepo();
    const { port } = await startDaemon(repo, {
      orders: [orderOf('hold-pr', 'delivered', 42)],
    });
    const draftCalls: DraftPrCall[] = [];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'draft', 'hold-pr', '--json'],
      depsOf(repo, port, forgeWith({ draftCalls }), out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(draftCalls).toEqual([{ cwd: repo, prNumber: 42, isDraft: true }]);
    expect(JSON.parse(out[0]!)).toEqual({
      ref: 'hold-pr',
      prNumber: 42,
      slug: 'hold-pr',
      isDraft: true,
    });
  });

  it('marks a numeric PR ready when --ready is passed', async () => {
    const repo = makeRepo();
    const draftCalls: DraftPrCall[] = [];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'draft', '#55', '--ready', '--json'],
      depsOf(repo, 1, forgeWith({ draftCalls }), out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(draftCalls).toEqual([{ cwd: repo, prNumber: 55, isDraft: false }]);
    expect(JSON.parse(out[0]!)).toEqual({
      ref: '#55',
      prNumber: 55,
      slug: null,
      isDraft: false,
    });
  });
});

describe('genba pr merge', () => {
  it('merges a delivered PR with default squash options and syncs Factory state', async () => {
    const repo = makeRepo();
    const { port, posted } = await startDaemon(repo, {
      orders: [orderOf('ready-pr', 'delivered', 42)],
    });
    const mergeCalls: MergeCall[] = [];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'merge', 'ready-pr'],
      depsOf(repo, port, forgeWith({ mergeCalls }), out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(mergeCalls).toEqual([
      {
        cwd: repo,
        prNumber: 42,
        options: { method: 'squash', deleteBranch: true },
      },
    ]);
    expect(posted).toEqual([
      { updates: [{ slug: 'ready-pr', outcome: 'merged' }] },
    ]);
    expect(out).toEqual(['merged ready-pr (PR #42, squash)']);
  });

  it('forwards method and no-delete-branch flags and prints JSON', async () => {
    const repo = makeRepo();
    const { port, posted } = await startDaemon(repo, {
      orders: [orderOf('rebase-pr', 'delivered', 55)],
    });
    const mergeCalls: MergeCall[] = [];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      [
        'pr',
        'merge',
        'rebase-pr',
        '--method',
        'rebase',
        '--no-delete-branch',
        '--json',
      ],
      depsOf(repo, port, forgeWith({ mergeCalls }), out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(mergeCalls).toEqual([
      {
        cwd: repo,
        prNumber: 55,
        options: { method: 'rebase', deleteBranch: false },
      },
    ]);
    expect(posted).toEqual([
      { updates: [{ slug: 'rebase-pr', outcome: 'merged' }] },
    ]);
    expect(JSON.parse(out[0]!)).toEqual({
      slug: 'rebase-pr',
      prNumber: 55,
      method: 'rebase',
      deleteBranch: false,
      updated: [{ slug: 'rebase-pr', status: 'merged' }],
      skipped: [],
    });
  });

  it('rejects an invalid merge method before calling the daemon', async () => {
    const repo = makeRepo();
    const mergeCalls: MergeCall[] = [];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'merge', 'ready-pr', '--method', 'fast-forward'],
      depsOf(repo, 1, forgeWith({ mergeCalls }), out, err),
    );

    expect(code).not.toBe(EXIT.ok);
    expect(mergeCalls).toEqual([]);
    expect(err.join('\n')).toContain('invalid --method value "fast-forward"');
  });

  it('refuses to merge a blocked order without calling forge.mergePr', async () => {
    const repo = makeRepo();
    const { port, posted } = await startDaemon(repo, {
      orders: [orderOf('blocked-pr', 'blocked', 17)],
    });
    const mergeCalls: MergeCall[] = [];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'merge', 'blocked-pr'],
      depsOf(repo, port, forgeWith({ mergeCalls }), out, err),
    );

    expect(code).not.toBe(EXIT.ok);
    expect(mergeCalls).toEqual([]);
    expect(posted).toEqual([]);
    expect(err.join('\n')).toContain(
      'order blocked-pr cannot be merged from status blocked: must be delivered',
    );
  });

  it('fails non-zero when order has no PR', async () => {
    const repo = makeRepo();
    const { port } = await startDaemon(repo, {
      orders: [orderOf('no-pr', 'delivered', null)],
    });
    const mergeCalls: MergeCall[] = [];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'merge', 'no-pr'],
      depsOf(repo, port, forgeWith({ mergeCalls }), out, err),
    );

    expect(code).not.toBe(EXIT.ok);
    expect(mergeCalls).toEqual([]);
    expect(err.join('\n')).toContain('order no-pr has no PR');
  });

  it('exits non-zero with gc pr sync hint when Factory sync fails after remote merge', async () => {
    const repo = makeRepo();
    const { port } = await startDaemon(repo, {
      orders: [orderOf('sync-fails', 'delivered', 42)],
      syncStatus: 500,
    });
    const mergeCalls: MergeCall[] = [];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'merge', 'sync-fails'],
      depsOf(repo, port, forgeWith({ mergeCalls }), out, err),
    );

    expect(code).not.toBe(EXIT.ok);
    expect(mergeCalls).toHaveLength(1);
    expect(err.join('\n')).toContain('PR #42 merged remotely');
    expect(err.join('\n')).toContain('gc pr sync');
  });

  it('rejects merge for non-git-forge projects without calling forge.mergePr', async () => {
    const repo = makeRepo();
    const dirProject: Project = {
      id: 'proj-dir',
      name: 'docs',
      adapter: 'dir',
      rootPath: repo,
      maxCells: 1,
      configJson: null,
      createdAt: '2026-11-30T10:00:00.000Z',
      updatedAt: '2026-11-30T10:00:00.000Z',
    };
    const { port, posted } = await startDaemon(repo, {
      orders: [orderOf('doc-order', 'delivered', 42)],
      projects: [dirProject],
    });
    const mergeCalls: MergeCall[] = [];
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['pr', 'merge', 'doc-order', '--project', 'docs'],
      depsOf(repo, port, forgeWith({ mergeCalls }), out, err),
    );

    expect(code).not.toBe(EXIT.ok);
    expect(mergeCalls).toEqual([]);
    expect(posted).toEqual([]);
    expect(err.join('\n')).toContain(
      'project docs uses adapter "dir"; PR commands require a git-forge project',
    );
  });
});
