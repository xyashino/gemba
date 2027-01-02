import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ForgePort } from '@repo/cell/probes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CliDeps } from '../cli/context.ts';
import type { PublishResult } from '../cli/commands/orders.ts';
import { runCli } from '../cli/main.ts';
import { EXIT } from '../domain/exit-codes.ts';

type ForgeIssue = Awaited<ReturnType<ForgePort['getIssue']>>;

const daemon = vi.hoisted(() => ({
  existingOrders: [] as Array<Record<string, unknown>>,
  imported: [] as Array<Record<string, unknown>>,
  requests: [] as Array<{ method: string; path: string; body?: unknown }>,
}));

vi.mock('../cli/daemon-link.ts', () => ({
  resolveProjectOf: async () => ({
    id: 'proj-publish',
    name: 'demo',
    adapter: 'git-forge',
    rootPath: '/tmp',
    maxCells: 1,
    configJson: null,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
  }),
  findDaemon: async () => null,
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
    throw new Error('unexpected requireDaemon');
  },
}));

const tempDirs: string[] = [];

const makeRepo = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'genba-orders-publish-'));
  tempDirs.push(root);
  mkdirSync(join(root, '.genba/lines'), { recursive: true });
  mkdirSync(join(root, 'orders'), { recursive: true });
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
  writeFileSync(join(root, '.genba/lines/custom.yml'), 'name: custom\n');
  return root;
};

const writeOrder = (root: string, name: string, content: string): string => {
  const file = join(root, 'orders', name);
  writeFileSync(file, content);
  return file;
};

const makeForge = (
  initialIssues: ForgeIssue[] = [],
  options: { failOnCreateCall?: number } = {},
) => {
  const issues = [...initialIssues];
  let nextNumber =
    issues.reduce((max, issue) => Math.max(max, issue.number), 0) + 1;
  let createCalls = 0;

  const listIssues = vi.fn(async () => [...issues]);
  const getIssue = vi.fn(async (_cwd: string, issueNumber: number) => {
    const found = issues.find((issue) => issue.number === issueNumber);
    if (!found) throw new Error(`issue #${issueNumber} not found`);
    return found;
  });
  const createIssue = vi.fn(
    async (spec: Parameters<ForgePort['createIssue']>[0]) => {
      createCalls += 1;
      if (
        options.failOnCreateCall !== undefined &&
        createCalls === options.failOnCreateCall
      ) {
        throw new Error('forge temporarily unavailable');
      }
      const number = nextNumber++;
      const url = `https://github.com/acme/app/issues/${number}`;
      issues.push({
        number,
        url,
        title: spec.title,
        body: spec.body,
        state: 'open',
        labels: (spec.labels ?? []).map((label) => label.name),
        updatedAt: '2026-12-29T00:00:00.000Z',
      });
      return { number, url, warnings: [] };
    },
  );

  const forgeFields: Partial<ForgePort> = {
    publishPr: vi.fn(),
    upsertAndonIssue: vi.fn(),
    listIssues,
    getIssue,
    createIssue,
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

  return {
    forge: forgeFields as ForgePort,
    listIssues,
    createIssue,
    issues,
  };
};

const makeDeps = (
  root: string,
  out: string[],
  err: string[],
  forge: ForgePort,
): CliDeps => ({
  cwd: root,
  port: 7072,
  selfCommand: [],
  version: null,
  buildCommit: null,
  sourceDir: null,
  binaryPath: 'genba',
  git: {} as CliDeps['git'],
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
});

afterEach(() => {
  daemon.existingOrders = [];
  daemon.imported = [];
  daemon.requests = [];
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('genba order publish', () => {
  it('publishes a 3-level chain in topological order rewriting depends_on to issue numbers', async () => {
    const root = makeRepo();
    writeOrder(
      root,
      'step-c.md',
      '---\ntitle: Step C\ndepends_on: step-b\n---\n\nThird\n',
    );
    writeOrder(
      root,
      'step-b.md',
      '---\ntitle: Step B\ndepends_on: step-a\nline: custom\n---\n\nSecond\n',
    );
    writeOrder(root, 'step-a.md', '---\ntitle: Step A\n---\n\nFirst\n');
    const { forge, createIssue } = makeForge();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'publish', '--json'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    const parsed = JSON.parse(out.join('\n')) as PublishResult;
    expect(parsed.created.map((item) => item.slug)).toEqual([
      'step-a',
      'step-b',
      'step-c',
    ]);
    expect(parsed.created.map((item) => item.issueNumber)).toEqual([1, 2, 3]);
    expect(parsed.created.map((item) => item.parentIssueNumber)).toEqual([
      null,
      1,
      2,
    ]);
    expect(parsed.skipped).toEqual([]);
    expect(parsed.deleted).toEqual([]);
    expect(parsed.imported).toBe(0);

    expect(createIssue.mock.calls[0]?.[0]?.body).not.toContain('depends_on:');
    expect(createIssue.mock.calls[1]?.[0]?.body).toContain('depends_on: "#1"');
    expect(createIssue.mock.calls[2]?.[0]?.body).toContain('depends_on: "#2"');
  });

  it('resolves a parent outside the batch from existing open issues', async () => {
    const root = makeRepo();
    writeOrder(
      root,
      'child-order.md',
      '---\ntitle: Child\ndepends_on: ext-parent\n---\n\nFollow up\n',
    );
    const { forge, createIssue } = makeForge([
      {
        number: 50,
        url: 'https://github.com/acme/app/issues/50',
        title: 'External Parent',
        body: '---\nslug: ext-parent\n---\n\nRoot\n',
        state: 'open',
        labels: ['genba:order'],
        updatedAt: '2026-12-29T00:00:00.000Z',
      },
    ]);
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'publish', '--json'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    const parsed = JSON.parse(out.join('\n')) as PublishResult;
    expect(parsed.created).toHaveLength(1);
    expect(parsed.created[0]?.parentIssueNumber).toBe(50);
    expect(createIssue.mock.calls[0]?.[0]?.body).toContain('depends_on: "#50"');
  });

  it('rejects dependency cycles before any forge write', async () => {
    const root = makeRepo();
    writeOrder(root, 'alpha.md', '---\ndepends_on: beta\n---\n\nA\n');
    writeOrder(root, 'beta.md', '---\ndepends_on: alpha\n---\n\nB\n');
    const { forge, createIssue } = makeForge();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'publish'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.refused);
    expect(err.join('\n')).toContain('cycle');
    expect(createIssue).not.toHaveBeenCalled();
  });

  it('rejects unknown parents before any forge write', async () => {
    const root = makeRepo();
    writeOrder(
      root,
      'orphan.md',
      '---\ndepends_on: missing-parent\n---\n\nOrphan\n',
    );
    const { forge, createIssue } = makeForge();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'publish'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.refused);
    expect(err.join('\n')).toContain('missing parent');
    expect(createIssue).not.toHaveBeenCalled();
  });

  it('rejects orders containing secrets before any forge call', async () => {
    const root = makeRepo();
    const fakeToken = ['ghp', '_'.repeat(1), 'a'.repeat(36)].join('');
    writeOrder(root, 'leaky.md', `---\ntitle: Leaky\n---\n\n${fakeToken}\n`);
    const { forge, listIssues, createIssue } = makeForge();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'publish'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.refused);
    expect(err.join('\n')).toContain('secret detected');
    expect(listIssues).not.toHaveBeenCalled();
    expect(createIssue).not.toHaveBeenCalled();
  });

  it('rejects unknown lines before any forge call', async () => {
    const root = makeRepo();
    writeOrder(root, 'bad-line.md', '---\nline: nope\n---\n\nBad line\n');
    const { forge, listIssues, createIssue } = makeForge();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'publish'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.refused);
    expect(err.join('\n')).toContain('unknown line');
    expect(listIssues).not.toHaveBeenCalled();
    expect(createIssue).not.toHaveBeenCalled();
  });

  it('previews plan with --dry-run making zero forge writes and deleting zero files', async () => {
    const root = makeRepo();
    const fileA = writeOrder(root, 'order-a.md', '---\ntitle: A\n---\n\nA\n');
    const fileB = writeOrder(
      root,
      'order-b.md',
      '---\ntitle: B\ndepends_on: order-a\n---\n\nB\n',
    );
    const { forge, createIssue } = makeForge();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'publish', '--dry-run', '--delete'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(createIssue).not.toHaveBeenCalled();
    expect(existsSync(fileA)).toBe(true);
    expect(existsSync(fileB)).toBe(true);
    expect(out.join('\n')).toContain('dry-run: create order-a');
    expect(out.join('\n')).toContain('dry-run: create order-b');
  });

  it('deletes only published files on partial failure and skips them on retry', async () => {
    const root = makeRepo();
    const file1 = writeOrder(root, 'one.md', '---\ntitle: One\n---\n\nFirst\n');
    const file2 = writeOrder(
      root,
      'two.md',
      '---\ntitle: Two\ndepends_on: one\n---\n\nSecond\n',
    );
    const file3 = writeOrder(
      root,
      'three.md',
      '---\ntitle: Three\ndepends_on: two\n---\n\nThird\n',
    );
    const firstForge = makeForge([], { failOnCreateCall: 2 });
    const firstOut: string[] = [];
    const firstErr: string[] = [];

    const firstCode = await runCli(
      ['order', 'publish', '--delete'],
      makeDeps(root, firstOut, firstErr, firstForge.forge),
    );

    expect(firstCode).toBe(EXIT.refused);
    expect(firstErr.join('\n')).toContain('forge temporarily unavailable');

    expect(existsSync(file1)).toBe(false);
    expect(existsSync(file2)).toBe(true);
    expect(existsSync(file3)).toBe(true);
    expect(firstForge.issues).toHaveLength(1);
    expect(firstForge.issues[0]?.number).toBe(1);

    writeOrder(root, 'one.md', '---\ntitle: One\n---\n\nFirst\n');
    const retryForge = makeForge(firstForge.issues);
    const retryOut: string[] = [];
    const retryErr: string[] = [];

    const retryCode = await runCli(
      ['order', 'publish', '--delete', '--json'],
      makeDeps(root, retryOut, retryErr, retryForge.forge),
    );

    expect(retryCode).toBe(EXIT.ok);
    expect(retryErr).toEqual([]);
    const parsed = JSON.parse(retryOut.join('\n')) as PublishResult;
    expect(parsed.skipped).toEqual([
      {
        slug: 'one',
        issueNumber: 1,
        reason: 'already open',
        file: file1,
      },
    ]);
    expect(parsed.created.map((item) => item.slug)).toEqual(['two', 'three']);
    expect(parsed.created.map((item) => item.parentIssueNumber)).toEqual([
      1, 2,
    ]);
    expect(retryForge.createIssue.mock.calls[0]?.[0]?.body).toContain(
      'depends_on: "#1"',
    );
    expect(retryForge.createIssue.mock.calls[1]?.[0]?.body).toContain(
      'depends_on: "#2"',
    );
    expect(existsSync(file1)).toBe(true);
    expect(existsSync(file2)).toBe(false);
    expect(existsSync(file3)).toBe(false);
  });

  it('imports newly created issues when --import is set', async () => {
    const root = makeRepo();
    writeOrder(root, 'one.md', '---\ntitle: One\n---\n\nFirst\n');
    const { forge } = makeForge();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['order', 'publish', '--import', '--json'],
      makeDeps(root, out, err, forge),
    );

    expect(code).toBe(EXIT.ok);
    const parsed = JSON.parse(out.join('\n')) as PublishResult;
    expect(parsed.imported).toBe(1);
    expect(daemon.imported).toHaveLength(1);
    expect(daemon.imported[0]?.slug).toBe('one');
    const importRequest = daemon.requests.find(
      (req) => req.method === 'POST' && req.path === '/orders/import',
    );
    expect(importRequest?.body).toMatchObject({ projectId: 'proj-publish' });
  });
});
