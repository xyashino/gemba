import { describe, expect, expectTypeOf, it } from 'vitest';
import type { SnapshotReply } from '@repo/contracts/factory.contract';
import { createCliFactoryClient } from '../cli-client.ts';
import { ApiError, ApiUnreachableError } from '../errors.ts';

type RecordedCall = {
  url: string;
  init: RequestInit;
};

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const EMPTY_STATS = {
  filters: { line: null, since: null, sinceIso: null },
  totals: {
    orders: 0,
    ordersByStatus: {
      queued: 0,
      running: 0,
      blocked: 0,
      delivered: 0,
      merged: 0,
      closed: 0,
      cancelled: 0,
    },
    jobs: 0,
    passedJobs: 0,
    failedJobs: 0,
    envErrorJobs: 0,
    retries: 0,
    flakyChecks: 0,
    durationMs: 0,
    costUsd: 0,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    missingCostJobs: 0,
    missingUsageJobs: 0,
  },
  byLine: [],
  byRunnerModel: [],
  topOrders: [],
};

const SAMPLE_ORDER = {
  id: 'ord-1',
  slug: 'add-login',
  title: 'Add login',
  body: 'body',
  line: 'standard',
  type: null,
  priority: 'medium' as const,
  status: 'queued' as const,
  parentSlug: null,
  planId: null,
  issueNumber: null,
  issueUrl: null,
  prUrl: null,
  prNumber: null,
  prOutcome: null,
  createdAt: '2026-12-29T10:00:00.000Z',
  updatedAt: '2026-12-29T10:00:00.000Z',
  startedAt: null,
  deliveredAt: null,
  mergedAt: null,
};

const SAMPLE_INCIDENT = {
  id: 'inc-1',
  orderId: 'ord-1',
  stepId: null,
  reason: 'operator_blocked' as const,
  triageOwner: 'supervisor' as const,
  summary: 'Needs review',
  diagnosis: null,
  issueUrl: null,
  draftPrUrl: null,
  resolution: null,
  createdAt: '2026-12-29T10:00:00.000Z',
  resolvedAt: null,
};

const makeClient = (
  handler: (call: RecordedCall) => Response | Promise<Response>,
) => {
  const calls: RecordedCall[] = [];
  const client = createCliFactoryClient({
    url: 'http://127.0.0.1:9999',
    token: 'tok-cli',
    fetch: async (url, init) => {
      const call = { url, init };
      calls.push(call);
      return handler(call);
    },
  });
  return { client, calls };
};

describe('createCliFactoryClient', () => {
  it('fetches typed health, stats, and shutdown with bearer auth', async () => {
    const { client, calls } = makeClient((call) => {
      if (call.url.endsWith('/health')) {
        return jsonResponse({
          code: 200,
          host: 'test-host',
          version: '0.1.0',
          projectsCount: 1,
          pid: 42,
          eventSeq: 9,
          desired: 1,
          crashLoop: false,
          cells: [],
        });
      }
      if (call.url.includes('/stats')) {
        return jsonResponse({ code: 200, ...EMPTY_STATS });
      }
      return jsonResponse({ code: 200 });
    });

    const health = await client.health();
    const stats = await client.stats({ line: 'fast', since: '7d' });
    const shutdown = await client.shutdown();

    expect(health.eventSeq).toBe(9);
    expect(health.version).toBe('0.1.0');
    expect(stats.totals.orders).toBe(0);
    expect(shutdown.code).toBe(200);
    expect(calls[0]?.url).toBe('http://127.0.0.1:9999/api/v1/health');
    expect(new Headers(calls[0]?.init.headers).get('authorization')).toBe(
      'Bearer tok-cli',
    );
    expect(calls[1]?.url).toBe(
      'http://127.0.0.1:9999/api/v1/stats?line=fast&since=7d',
    );
    expect(calls[2]?.init.method).toBe('POST');
  });

  it('returns typed unchanged and full snapshot replies', async () => {
    let unchanged = true;
    const { client, calls } = makeClient(() =>
      unchanged
        ? jsonResponse({ code: 200, unchanged: true, seq: 5 })
        : jsonResponse({
            code: 200,
            unchanged: false,
            seq: 6,
            health: {
              host: 'test-host',
              version: '0.1.0',
              projectsCount: 1,
              pid: 42,
              eventSeq: 6,
              desired: 1,
              crashLoop: false,
              cells: [],
            },
            projects: [],
            orders: [{ ...SAMPLE_ORDER, waitingOn: null }],
            incidents: [],
            stats: EMPTY_STATS,
          }),
    );

    const first = await client.snapshot({ sinceSeq: 5, statsSince: '24h' });
    unchanged = false;
    const second = await client.snapshot();

    expectTypeOf(first).toEqualTypeOf<SnapshotReply>();
    expect(first).toEqual({ code: 200, unchanged: true, seq: 5 });
    expect(second.unchanged).toBe(false);
    expect(calls[0]?.url).toBe(
      'http://127.0.0.1:9999/api/v1/snapshot?sinceSeq=5&statsSince=24h',
    );
  });

  it('calls orders, incidents, and cells endpoints with typed payloads', async () => {
    const { client, calls } = makeClient((call) => {
      if (call.url.includes('/orders/import')) {
        return jsonResponse({ code: 200, imported: 1, skipped: 0 });
      }
      if (call.url.includes('/orders/sync-prs')) {
        return jsonResponse({ code: 200, updated: [], skipped: [] });
      }
      if (call.url.includes('/orders/ord-1/cancel')) {
        return jsonResponse({ code: 200, order: SAMPLE_ORDER });
      }
      if (call.url.includes('/orders/ord-1')) {
        return jsonResponse({
          code: 200,
          order: SAMPLE_ORDER,
          waitingOn: null,
          steps: [],
          jobs: [],
        });
      }
      if (call.url.includes('/orders')) {
        return jsonResponse({
          code: 200,
          items: [{ ...SAMPLE_ORDER, waitingOn: null }],
          nextCursor: null,
        });
      }
      if (call.url.includes('/incidents/inc-1/resolve')) {
        return jsonResponse({ code: 200, incident: SAMPLE_INCIDENT });
      }
      if (call.url.includes('/incidents')) {
        return jsonResponse({
          code: 200,
          items: [SAMPLE_INCIDENT],
          nextCursor: null,
        });
      }
      return jsonResponse({
        code: 200,
        desired: 2,
        crashLoop: false,
        cells: [],
      });
    });

    await client.orders.list({ status: 'queued', limit: 10 });
    await client.orders.get('ord-1');
    await client.orders.import({
      orders: [
        { slug: 'add-login', title: 'Add login', body: 'b', line: 'standard' },
      ],
    });
    await client.orders.cancel('ord-1');
    await client.orders.syncPrs({
      updates: [{ slug: 'add-login', outcome: 'merged' }],
    });
    await client.incidents.list({ openOnly: true });
    await client.incidents.resolve('inc-1', { resolution: 'retry_step' });
    const scaled = await client.cells.scale({ count: 2 });

    expect(scaled.desired).toBe(2);
    expect(calls.some((c) => c.url.includes('openOnly=true'))).toBe(true);
    expect(
      calls.some((c) => c.url.includes('/orders?limit=10&status=queued')),
    ).toBe(true);
  });

  it('streams SSE events with since cursor and suppresses abort errors', async () => {
    const controller = new AbortController();
    const { client, calls } = makeClient(() => {
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(
            encoder.encode(
              'id: 4\ndata: {"type":"order","at":"2026-12-29T10:00:00.000Z"}\n\n',
            ),
          );
        },
        pull() {
          controller.abort();
          throw new DOMException('aborted', 'AbortError');
        },
      });
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    });

    const received = [];
    for await (const frame of client.events.stream(controller.signal, {
      since: 3,
    })) {
      received.push(frame);
    }

    expect(calls[0]?.url).toBe('http://127.0.0.1:9999/api/v1/events?since=3');
    expect(received).toEqual([
      {
        seq: 4,
        data: { type: 'order', at: '2026-12-29T10:00:00.000Z' },
      },
    ]);
  });

  it('maps network errors to ApiUnreachableError and HTTP errors to ApiError', async () => {
    const unreachable = createCliFactoryClient({
      url: 'http://127.0.0.1:9999',
      token: 'tok',
      fetch: async () => {
        throw new TypeError('connect refused');
      },
    });
    await expect(unreachable.health()).rejects.toBeInstanceOf(
      ApiUnreachableError,
    );

    const typedError = makeClient(() =>
      jsonResponse({ code: 400, type: 'invalid', message: 'bad since' }, 400),
    );
    await expect(typedError.client.snapshot()).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      type: 'invalid',
      message: 'bad since',
    });

    const malformed = makeClient(
      () => new Response('not json', { status: 502 }),
    );
    try {
      await malformed.client.health();
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(502);
      expect((error as ApiError).type).toBe('unknown');
    }
  });

  it('calls projects endpoints and forwards projectId query filters', async () => {
    const project = {
      id: 'proj-1',
      name: 'genba',
      adapter: 'git-forge' as const,
      rootPath: '/srv/genba',
      maxCells: 1,
      configJson: null,
      createdAt: '2026-12-30T10:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
    };
    const { client, calls } = makeClient(({ url, init }) => {
      if (url.endsWith('/projects') && init.method === 'POST') {
        return jsonResponse({ code: 201, project }, 201);
      }
      if (url.endsWith('/projects') && init.method === 'GET') {
        return jsonResponse({ code: 200, items: [project] });
      }
      if (url.endsWith('/projects/proj-1') && init.method === 'GET') {
        return jsonResponse({ code: 200, project });
      }
      if (url.endsWith('/projects/proj-1') && init.method === 'PATCH') {
        return jsonResponse({
          code: 200,
          project: {
            ...project,
            configJson: { remoteUrl: 'https://github.com/org/genba.git' },
          },
        });
      }
      if (init.method === 'DELETE') {
        return jsonResponse({ code: 200, deleted: true });
      }
      if (url.includes('/orders?')) {
        return jsonResponse({ code: 200, items: [], nextCursor: null });
      }
      if (url.includes('/incidents?')) {
        return jsonResponse({ code: 200, items: [], nextCursor: null });
      }
      if (url.includes('/stats?')) {
        return jsonResponse({ code: 200, ...EMPTY_STATS });
      }
      return jsonResponse({ code: 200, unchanged: true, seq: 1 });
    });

    await client.projects.create({ name: 'genba', rootPath: '/srv/genba' });
    await client.projects.list();
    await client.projects.get('proj-1');
    await client.projects.update('proj-1', {
      configJson: { remoteUrl: 'https://github.com/org/genba.git' },
    });
    await client.projects.delete('proj-1', { force: true });
    await client.orders.list({ projectId: 'proj-1' });
    await client.incidents.list({ projectId: 'proj-1' });
    await client.stats({ projectId: 'proj-1' });
    await client.snapshot({ projectId: 'proj-1' });

    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[3]?.init.method).toBe('PATCH');
    expect(calls[3]?.url).toBe('http://127.0.0.1:9999/api/v1/projects/proj-1');
    expect(calls[4]?.url).toBe(
      'http://127.0.0.1:9999/api/v1/projects/proj-1?force=true',
    );
    expect(calls[4]?.init.method).toBe('DELETE');
    expect(calls[5]?.url).toContain('projectId=proj-1');
    expect(calls[6]?.url).toContain('projectId=proj-1');
    expect(calls[7]?.url).toContain('projectId=proj-1');
    expect(calls[8]?.url).toContain('projectId=proj-1');
  });
});
