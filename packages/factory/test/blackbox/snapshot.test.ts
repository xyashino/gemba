import { snapshotContract } from '@repo/contracts/factory.contract';
import { describe, expect, it } from 'vitest';
import { CELL_TOKEN, createTestApp } from '../support/test-app.ts';

const ORDER = {
  slug: 'add-snapshot',
  title: 'Add snapshot',
  body: 'body',
  line: 'standard',
};

const replyOf = async (response: Promise<Response>) => {
  const settled = await response;
  return { status: settled.status, body: await settled.json() };
};

describe('GET /api/v1/snapshot', () => {
  it('returns full snapshot with health, orders, open incidents, and stats', async () => {
    const app = createTestApp();
    await app.call('POST', '/orders/import', { body: { orders: [ORDER] } });
    const claim = await replyOf(
      app.call('POST', '/cells/claims', {
        token: CELL_TOKEN,
        body: { cellId: 'cell_1' },
      }),
    );
    const jobId = (claim.body as { assignment: { job: { id: string } } })
      .assignment.job.id;
    await app.call('POST', `/jobs/${jobId}/complete`, {
      token: CELL_TOKEN,
      body: {
        cellId: 'cell_1',
        durationMs: 100,
        outcome: { kind: 'blocked', reason: 'needs review' },
      },
    });

    const reply = await replyOf(app.call('GET', '/snapshot'));

    expect(reply.status).toBe(200);
    const parsed = snapshotContract.out[200].parse(reply.body);
    expect(parsed.unchanged).toBe(false);
    if (!parsed.unchanged) {
      expect(parsed.seq).toBeGreaterThan(0);
      expect(parsed.health.eventSeq).toBe(parsed.seq);
      expect(parsed.orders).toHaveLength(1);
      expect(parsed.orders[0]?.slug).toBe('add-snapshot');
      expect(parsed.incidents).toHaveLength(1);
      expect(parsed.stats.totals.orders).toBe(1);
      expect(parsed.stats.totals.jobs).toBe(1);
    }
  });

  it('returns unchanged without payload when sinceSeq matches latest event seq', async () => {
    const app = createTestApp();
    await app.call('POST', '/orders/import', { body: { orders: [ORDER] } });
    const first = snapshotContract.out[200].parse(
      (await replyOf(app.call('GET', '/snapshot'))).body,
    );

    const second = await replyOf(
      app.call('GET', `/snapshot?sinceSeq=${first.seq}`),
    );

    expect(second.status).toBe(200);
    expect(second.body).toEqual({
      code: 200,
      unchanged: true,
      seq: first.seq,
    });
  });

  it('returns full snapshot when sinceSeq lags behind latest event seq', async () => {
    const app = createTestApp();
    const initial = snapshotContract.out[200].parse(
      (await replyOf(app.call('GET', '/snapshot'))).body,
    );
    await app.call('POST', '/orders/import', { body: { orders: [ORDER] } });

    const reply = await replyOf(
      app.call('GET', `/snapshot?sinceSeq=${initial.seq}`),
    );

    expect(reply.status).toBe(200);
    const parsed = snapshotContract.out[200].parse(reply.body);
    expect(parsed.unchanged).toBe(false);
    if (!parsed.unchanged) {
      expect(parsed.seq).toBeGreaterThan(initial.seq);
      expect(parsed.orders).toHaveLength(1);
    }
  });

  it('applies statsSince filter to snapshot stats', async () => {
    const app = createTestApp();
    await app.call('POST', '/orders/import', { body: { orders: [ORDER] } });

    const reply = await replyOf(app.call('GET', '/snapshot?statsSince=24h'));

    expect(reply.status).toBe(200);
    const parsed = snapshotContract.out[200].parse(reply.body);
    expect(parsed.unchanged).toBe(false);
    if (!parsed.unchanged) {
      expect(parsed.stats.filters.since).toBe('24h');
      expect(parsed.stats.filters.sinceIso).not.toBeNull();
    }
  });

  it('returns recent persisted activity newest-first and honors activityLimit and projectId', async () => {
    const app = createTestApp();
    app.events.publish({
      type: 'order',
      at: '2026-12-31T10:00:00.000Z',
      projectId: 'proj-a',
      order: 'order-a',
      status: 'queued',
    });
    app.events.publish({
      type: 'order',
      at: '2026-12-31T10:01:00.000Z',
      projectId: 'proj-b',
      order: 'order-b',
      status: 'queued',
    });
    app.events.publish({
      type: 'cells',
      at: '2026-12-31T10:02:00.000Z',
      detail: '1/1',
    });

    const limited = await replyOf(app.call('GET', '/snapshot?activityLimit=2'));
    expect(limited.status).toBe(200);
    const parsedLimited = snapshotContract.out[200].parse(limited.body);
    expect(parsedLimited.unchanged).toBe(false);
    if (!parsedLimited.unchanged) {
      expect(parsedLimited.activity?.map((event) => event.type)).toEqual([
        'cells',
        'order',
      ]);
      expect(parsedLimited.activity?.[1]?.order).toBe('order-b');
    }

    const scoped = await replyOf(
      app.call('GET', '/snapshot?projectId=proj-a&activityLimit=10'),
    );
    expect(scoped.status).toBe(200);
    const parsedScoped = snapshotContract.out[200].parse(scoped.body);
    expect(parsedScoped.unchanged).toBe(false);
    if (!parsedScoped.unchanged) {
      expect(parsedScoped.activity?.map((event) => event.order)).toEqual([
        undefined,
        'order-a',
      ]);
    }
  });

  it('rejects invalid sinceSeq, statsSince, and activityLimit query parameters with 400', async () => {
    const app = createTestApp();

    for (const query of [
      'sinceSeq=abc',
      'sinceSeq=-1',
      'sinceSeq=',
      'statsSince=notadate',
      'activityLimit=0',
      'activityLimit=501',
      'activityLimit=abc',
    ]) {
      const reply = await replyOf(app.call('GET', `/snapshot?${query}`));
      expect(reply.status).toBe(400);
      expect(snapshotContract.out[400].safeParse(reply.body).success).toBe(
        true,
      );
    }
  });
});
