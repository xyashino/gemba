import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrderSummary } from '../cli/services/factory-queries.ts';
import { runIncidentList } from '../cli/commands/incidents.ts';
import { runQueue } from '../cli/commands/orders.ts';
import type { CliDeps } from '../cli/context.ts';
import { CliError } from '../cli/context.ts';
import { EXIT } from '../domain/exit-codes.ts';

const daemon = vi.hoisted(() => ({
  paths: [] as string[],
  orders: [] as OrderSummary[],
  incidents: [] as Record<string, unknown>[],
}));

vi.mock('../cli/daemon-link.ts', () => ({
  resolveProjectOf: async () => ({
    id: 'default',
    name: 'demo',
    adapter: 'git-forge',
    rootPath: '/tmp',
    maxCells: 1,
    configJson: null,
    createdAt: '2026-12-30T00:00:00.000Z',
    updatedAt: '2026-12-30T00:00:00.000Z',
  }),
  requireDaemon: async () => ({
    api: {
      orders: {
        list: async (query?: {
          limit?: number;
          cursor?: string;
          since?: string;
          until?: string;
        }) => {
          const params = new URLSearchParams({
            limit: String(query?.limit ?? 100),
            cursor: query?.cursor ?? '0',
          });
          if (query?.since !== undefined) params.set('since', query.since);
          if (query?.until !== undefined) params.set('until', query.until);
          daemon.paths.push(`/orders?${params.toString()}`);
          return {
            code: 200,
            items: daemon.orders,
            nextCursor: null,
          };
        },
      },
      incidents: {
        list: async (query?: { limit?: number; openOnly?: boolean }) => {
          daemon.paths.push(
            `/incidents?limit=${query?.limit ?? 100}&openOnly=${query?.openOnly ?? true}`,
          );
          return {
            code: 200,
            items: daemon.incidents,
            nextCursor: null,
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
  }),
}));

const makeOrder = (slug: string, createdAt: string): OrderSummary => ({
  id: `id-${slug}`,
  projectId: 'default',
  slug,
  title: slug,
  body: 'body',
  line: 'standard',
  type: null,
  priority: 'medium',
  status: 'queued',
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
  createdAt,
  updatedAt: createdAt,
  startedAt: null,
  deliveredAt: null,
  mergedAt: null,
  runOptions: null,
  waitingOn: null,
});

const depsOf = (outputs: string[]): CliDeps => ({
  cwd: '/tmp',
  port: 7072,
  selfCommand: [],
  version: null,
  buildCommit: null,
  sourceDir: null,
  binaryPath: 'genba',
  git: {} as CliDeps['git'],
  process: {} as CliDeps['process'],
  catalog: {} as CliDeps['catalog'],
  forgeOf: () => {
    throw new Error('unused');
  },
  out: (text) => outputs.push(text),
  err: () => {},
});

afterEach(() => {
  daemon.paths = [];
  daemon.orders = [];
  daemon.incidents = [];
});

describe('genba queue', () => {
  it('defaults to last 7d and shows at most 5 newest orders first', async () => {
    daemon.orders = [
      makeOrder('order-1', '2026-12-21T10:00:00.000Z'),
      makeOrder('order-2', '2026-12-22T10:00:00.000Z'),
      makeOrder('order-3', '2026-12-23T10:00:00.000Z'),
      makeOrder('order-4', '2026-12-24T10:00:00.000Z'),
      makeOrder('order-5', '2026-12-25T10:00:00.000Z'),
      makeOrder('order-6', '2026-12-26T10:00:00.000Z'),
    ];
    const out: string[] = [];

    const code = await runQueue(depsOf(out), { json: true });

    expect(code).toBe(EXIT.ok);
    expect(daemon.paths).toEqual(['/orders?limit=100&cursor=0&since=7d']);
    const parsed = JSON.parse(out.join('\n')) as {
      desired: number;
      orders: OrderSummary[];
    };
    expect(parsed.desired).toBe(1);
    expect(parsed.orders.map((o) => o.slug)).toEqual([
      'order-6',
      'order-5',
      'order-4',
      'order-3',
      'order-2',
    ]);
  });

  it('omits implicit 7d since when only --until is provided', async () => {
    daemon.orders = [makeOrder('old-order', '2026-11-10T10:00:00.000Z')];
    const out: string[] = [];

    const code = await runQueue(depsOf(out), {
      json: false,
      until: '2026-12-01',
    });

    expect(code).toBe(EXIT.ok);
    expect(daemon.paths).toEqual([
      '/orders?limit=100&cursor=0&until=2026-12-01',
    ]);
    expect(out.join('\n')).toContain('old-order');
  });

  it('forwards explicit --since and --until and applies --limit', async () => {
    daemon.orders = [
      makeOrder('a', '2026-12-20T10:00:00.000Z'),
      makeOrder('b', '2026-12-20T10:00:00.000Z'),
      makeOrder('c', '2026-12-21T10:00:00.000Z'),
    ];
    const out: string[] = [];

    const code = await runQueue(depsOf(out), {
      json: true,
      since: '30d',
      until: '2026-12-25',
      limit: '2',
    });

    expect(code).toBe(EXIT.ok);
    expect(daemon.paths).toEqual([
      '/orders?limit=100&cursor=0&since=30d&until=2026-12-25',
    ]);
    const parsed = JSON.parse(out.join('\n')) as {
      desired: number;
      orders: OrderSummary[];
    };
    expect(parsed.desired).toBe(1);
    expect(parsed.orders.map((o) => o.slug)).toEqual(['c', 'b']);
  });

  it('shows all orders with no implicit date window or cap on --all', async () => {
    daemon.orders = Array.from({ length: 7 }, (_, idx) =>
      makeOrder(`order-${idx + 1}`, `2026-12-0${idx + 1}T10:00:00.000Z`),
    );
    const out: string[] = [];

    const code = await runQueue(depsOf(out), { json: true, all: true });

    expect(code).toBe(EXIT.ok);
    expect(daemon.paths).toEqual(['/orders?limit=100&cursor=0']);
    const parsed = JSON.parse(out.join('\n')) as { orders: OrderSummary[] };
    expect(parsed.orders).toHaveLength(7);
  });

  it.each(['0', '-2', '1.5', 'abc'])(
    'rejects invalid --limit %s before calling daemon',
    async (limit) => {
      await expect(
        runQueue(depsOf([]), { json: false, limit }),
      ).rejects.toBeInstanceOf(CliError);
      expect(daemon.paths).toEqual([]);
    },
  );

  it('rejects --all combined with --limit', async () => {
    await expect(
      runQueue(depsOf([]), { json: false, all: true, limit: '3' }),
    ).rejects.toBeInstanceOf(CliError);
    expect(daemon.paths).toEqual([]);
  });

  it('prints no orders when filtered list is empty', async () => {
    const out: string[] = [];

    const code = await runQueue(depsOf(out), { json: false });

    expect(code).toBe(EXIT.ok);
    expect(out.join('\n')).toContain('no orders');
  });

  it('keeps genba incident resolving slugs for older orders without date filter', async () => {
    daemon.orders = [makeOrder('legacy-order', '2026-01-01T00:00:00.000Z')];
    daemon.incidents = [
      {
        id: 'inc-1',
        orderId: 'id-legacy-order',
        stepId: null,
        reason: 'env_error',
        triageOwner: 'supervisor',
        summary: 'failed',
        diagnosis: null,
        issueUrl: null,
        draftPrUrl: null,
        resolution: null,
        createdAt: '2026-12-27T00:00:00.000Z',
        resolvedAt: null,
      },
    ];
    const out: string[] = [];

    const code = await runIncidentList(depsOf(out), {
      all: false,
      json: false,
    });

    expect(code).toBe(EXIT.ok);
    expect(daemon.paths).toEqual([
      '/incidents?limit=100&openOnly=true',
      '/orders?limit=100&cursor=0',
    ]);
    expect(out.join('\n')).toContain('legacy-order');
  });
});
