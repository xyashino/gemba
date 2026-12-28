import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseOrderMarkdown } from '@repo/line/order';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CliDeps } from '../cli/context.ts';
import { runCli } from '../cli/main.ts';
import type { InboxResult } from '../cli/commands/orders.ts';
import { EXIT } from '../domain/exit-codes.ts';

const daemon = vi.hoisted(() => ({
  running: false,
  knownSlugs: [] as string[],
  imported: [] as Array<Record<string, unknown>>,
  requests: [] as Array<{ method: string; path: string; body?: unknown }>,
}));

vi.mock('../cli/daemon-link.ts', () => ({
  findDaemon: async () =>
    daemon.running
      ? {
          api: {
            request: async (method: string, path: string, body?: unknown) => {
              daemon.requests.push({ method, path, body });
              return {
                code: 200,
                items: daemon.knownSlugs.map((slug) => ({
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
                  prUrl: null,
                  prNumber: null,
                  prOutcome: null,
                  createdAt: '2026-12-27T00:00:00.000Z',
                  updatedAt: '2026-12-27T00:00:00.000Z',
                  startedAt: null,
                  deliveredAt: null,
                  mergedAt: null,
                  waitingOn: null,
                })),
                nextCursor: null,
              };
            },
          },
          health: {
            code: 200,
            repoRoot: '',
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
      request: async (method: string, path: string, body?: unknown) => {
        daemon.requests.push({ method, path, body });
        if (method === 'POST' && path === '/orders/import') {
          const payload = body as { orders: Array<Record<string, unknown>> };
          daemon.imported.push(...payload.orders);
          return {
            code: 200,
            imported: payload.orders.length,
            skipped: 0,
            orderIds: payload.orders.map((order) => `id-${String(order.slug)}`),
          };
        }
        return { code: 200, items: [], nextCursor: null };
      },
    },
    health: {
      code: 200,
      repoRoot: '',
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

const makeRepo = (options: { orders?: boolean } = {}): string => {
  const root = mkdtempSync(join(tmpdir(), 'genba-orders-cli-'));
  tempDirs.push(root);
  mkdirSync(join(root, '.genba/lines'), { recursive: true });
  writeFileSync(
    join(root, '.genba/config.json'),
    JSON.stringify({
      project: 'demo',
      git: { provider: 'github', host: 'github.com', baseBranch: 'main' },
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
  if (options.orders !== false) {
    mkdirSync(join(root, 'orders'), { recursive: true });
  }
  return root;
};

const makeDeps = (
  root: string,
  out: string[],
  err: string[],
  overrides: Partial<CliDeps> = {},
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
  forgeOf: () => {
    throw new Error('unused');
  },
  out: (text) => out.push(text),
  err: (text) => err.push(text),
  ...overrides,
});

afterEach(() => {
  daemon.running = false;
  daemon.knownSlugs = [];
  daemon.imported = [];
  daemon.requests = [];
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('genba orders inbox', () => {
  it('lists ready, known, not_queued, and invalid files when daemon runs', async () => {
    const root = makeRepo();
    daemon.running = true;
    daemon.knownSlugs = ['known-order'];
    writeFileSync(
      join(root, 'orders/ready-order.md'),
      '---\ntitle: Ready Order\nline: fast\npriority: high\nparent: known-order\n---\n\nDo it\n',
    );
    writeFileSync(
      join(root, 'orders/known-order.md'),
      '---\ntitle: Known Order\nstatus: queued\n---\n\nAlready in daemon\n',
    );
    writeFileSync(
      join(root, 'orders/draft-order.md'),
      '---\ntitle: Draft Order\nstatus: draft\n---\n\nNot ready\n',
    );
    writeFileSync(
      join(root, 'orders/bad-order.md'),
      '---\npriority: urgent\n---\n\nInvalid priority\n',
    );
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['orders', 'inbox', '--json'],
      makeDeps(root, out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    const parsed = JSON.parse(out.join('\n')) as InboxResult;
    expect(parsed.daemonRunning).toBe(true);
    expect(parsed.lines).toEqual(['fast', 'standard']);
    expect(daemon.requests).toEqual([
      { method: 'GET', path: '/orders?limit=100&cursor=0', body: undefined },
    ]);
    expect(parsed.files.map((file) => [file.slug, file.state])).toEqual([
      ['bad-order', 'invalid'],
      ['draft-order', 'not_queued'],
      ['known-order', 'known'],
      ['ready-order', 'ready'],
    ]);
    const bad = parsed.files.find((file) => file.slug === 'bad-order');
    expect(bad?.error).toBeTruthy();
    expect(bad?.title).toBeNull();
    const ready = parsed.files.find((file) => file.slug === 'ready-order');
    expect(ready).toEqual({
      path: 'orders/ready-order.md',
      slug: 'ready-order',
      title: 'Ready Order',
      line: 'fast',
      priority: 'high',
      parentSlug: 'known-order',
      status: 'queued',
      body: 'Do it',
      state: 'ready',
      error: null,
    });
  });

  it('never marks files known when daemon is stopped', async () => {
    const root = makeRepo();
    daemon.running = false;
    daemon.knownSlugs = ['queued-order'];
    writeFileSync(
      join(root, 'orders/queued-order.md'),
      '---\ntitle: Queued Order\n---\n\nBody\n',
    );
    writeFileSync(
      join(root, 'orders/hold-order.md'),
      '---\ntitle: Hold Order\nstatus: draft\n---\n\nHold\n',
    );
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['orders', 'inbox', '--json'],
      makeDeps(root, out, err),
    );

    expect(code).toBe(EXIT.ok);
    const parsed = JSON.parse(out.join('\n')) as InboxResult;
    expect(parsed.daemonRunning).toBe(false);
    expect(parsed.files.map((file) => [file.slug, file.state])).toEqual([
      ['hold-order', 'not_queued'],
      ['queued-order', 'ready'],
    ]);
  });

  it('returns empty files list when orders folder is missing', async () => {
    const root = makeRepo({ orders: false });
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['orders', 'inbox', '--json'],
      makeDeps(root, out, err),
    );

    expect(code).toBe(EXIT.ok);
    const parsed = JSON.parse(out.join('\n')) as InboxResult;
    expect(parsed.files).toEqual([]);
    expect(parsed.lines).toEqual(['fast', 'standard']);
  });

  it('prints a summary table without --json', async () => {
    const root = makeRepo();
    writeFileSync(
      join(root, 'orders/sample-order.md'),
      '---\ntitle: Sample\n---\n\nBody\n',
    );
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(['orders', 'inbox'], makeDeps(root, out, err));

    expect(code).toBe(EXIT.ok);
    const text = out.join('\n');
    expect(text).toContain('daemon: stopped');
    expect(text).toContain('sample-order');
    expect(text).toContain('ready');
  });
});

describe('genba orders create', () => {
  it('derives slug from title and writes valid YAML frontmatter', async () => {
    const root = makeRepo({ orders: false });
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['orders', 'create', '--title', 'Add CLI: Inbox & Create!'],
      makeDeps(root, out, err),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    expect(out.join('\n')).toContain('orders/add-cli-inbox-create.md');
    const content = readFileSync(
      join(root, 'orders/add-cli-inbox-create.md'),
      'utf8',
    );
    const parsed = parseOrderMarkdown(
      'add-cli-inbox-create',
      content,
      'standard',
    );
    expect(parsed.title).toBe('Add CLI: Inbox & Create!');
    expect(parsed.line).toBe('standard');
    expect(parsed.priority).toBe('medium');
    expect(parsed.status).toBe('queued');
  });

  it('creates order from stdin with flags and imports into daemon', async () => {
    const root = makeRepo();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      [
        'orders',
        'create',
        '--title',
        'Ship Orders Inbox',
        '--slug',
        'ship-inbox',
        '--line',
        'fast',
        '--priority',
        'high',
        '--type',
        'feat',
        '--parent',
        'base-order',
        '--body-stdin',
        '--import',
        '--json',
      ],
      makeDeps(root, out, err, {
        readStdin: async () => '## Objective\n\nShip it.\n',
      }),
    );

    expect(code).toBe(EXIT.ok);
    expect(err).toEqual([]);
    const parsed = JSON.parse(out.join('\n')) as {
      path: string;
      slug: string;
      line: string;
      priority: string;
      type: string;
      parentSlug: string;
      imported: number;
    };
    expect(parsed).toMatchObject({
      path: 'orders/ship-inbox.md',
      slug: 'ship-inbox',
      line: 'fast',
      priority: 'high',
      type: 'feat',
      parentSlug: 'base-order',
      imported: 1,
    });
    expect(daemon.imported).toHaveLength(1);
    expect(daemon.imported[0]?.slug).toBe('ship-inbox');
    const content = readFileSync(join(root, 'orders/ship-inbox.md'), 'utf8');
    expect(content).toContain('## Objective');
  });

  it('refuses to overwrite an existing order file', async () => {
    const root = makeRepo();
    writeFileSync(join(root, 'orders/existing.md'), '# Existing\n');
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      [
        'orders',
        'create',
        '--title',
        'Existing',
        '--slug',
        'existing',
        '--import',
      ],
      makeDeps(root, out, err),
    );

    expect(code).toBe(EXIT.refused);
    expect(err.join('\n')).toContain('already exists');
    expect(daemon.imported).toHaveLength(0);
    expect(readFileSync(join(root, 'orders/existing.md'), 'utf8')).toBe(
      '# Existing\n',
    );
  });

  it.each([
    [['orders', 'create'], '--title is required'],
    [
      ['orders', 'create', '--title', 'Bad', '--slug', 'BAD_SLUG'],
      'invalid slug',
    ],
    [
      ['orders', 'create', '--title', 'Bad', '--line', 'missing-line'],
      'unknown line',
    ],
    [
      ['orders', 'create', '--title', 'Bad', '--priority', 'urgent'],
      'invalid priority',
    ],
    [['orders', 'create', '--title', 'Bad', '--type', 'story'], 'invalid type'],
    [
      ['orders', 'create', '--title', 'Bad', '--parent', 'BAD_PARENT'],
      'invalid parent slug',
    ],
    [
      ['orders', 'create', '--title', 'Bad', '--body', 'text', '--body-stdin'],
      '--body cannot be combined with --body-stdin',
    ],
  ])('rejects invalid create input %j', async (argv, expectedError) => {
    const root = makeRepo();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(argv, makeDeps(root, out, err));

    expect(code).toBe(EXIT.refused);
    expect(err.join('\n')).toContain(expectedError);
  });
});

describe('orders CLI help', () => {
  it('documents orders inbox and orders create in usage', async () => {
    const root = makeRepo();
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(['--help'], makeDeps(root, out, err));

    expect(code).toBe(EXIT.ok);
    const usage = out.join('\n');
    expect(usage).toContain('orders inbox [--json]');
    expect(usage).toContain('orders create --title <title>');
  });
});
