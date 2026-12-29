import { describe, expect, it } from 'vitest';
import { STANDARD_LINE } from '../support/standard-line.ts';
import { CELL_TOKEN, createTestApp } from '../support/test-app.ts';

type Call = ReturnType<typeof createTestApp>['call'];

const replyOf = async (response: Promise<Response>) => {
  const settled = await response;
  return { status: settled.status, body: (await settled.json()) as unknown };
};

const baseOrder = (slug: string, issueNumber: number, overrides = {}) => ({
  slug,
  title: `Order ${slug}`,
  body: 'initial body',
  line: 'standard',
  type: null,
  priority: 'medium',
  parentSlug: null,
  planId: null,
  issueNumber,
  issueUrl: `https://github.com/acme/app/issues/${issueNumber}`,
  ...overrides,
});

const getOrder = async (call: Call, slug: string) => {
  const res = await replyOf(call('GET', `/orders/${slug}`));
  expect(res.status).toBe(200);
  return (res.body as { order: Record<string, unknown> }).order;
};

const claimJob = async (call: Call) => {
  const res = await replyOf(
    call('POST', '/cells/claims', {
      token: CELL_TOKEN,
      body: { cellId: 'cell_1' },
    }),
  );
  expect(res.status).toBe(200);
  return (
    res.body as { assignment: { job: { id: string }; order: { slug: string } } }
  ).assignment;
};

const completeJob = async (call: Call, jobId: string, outcome: object) => {
  const res = await replyOf(
    call('POST', `/jobs/${jobId}/complete`, {
      token: CELL_TOKEN,
      body: { cellId: 'cell_1', durationMs: 10, outcome },
    }),
  );
  expect(res.status).toBe(200);
};

const deliverNext = async (call: Call, prNumber: number) => {
  const build = await claimJob(call);
  await completeJob(call, build.job.id, { kind: 'passed', summary: 'built' });
  const gate = await claimJob(call);
  await completeJob(call, gate.job.id, {
    kind: 'passed',
    summary: 'passed',
    evidence: [{ kind: 'check', name: 'test', commit: 'abc1234' }],
  });
  const audit = await claimJob(call);
  await completeJob(call, audit.job.id, {
    kind: 'passed',
    summary: 'audited',
  });
  const deliver = await claimJob(call);
  await completeJob(call, deliver.job.id, {
    kind: 'passed',
    summary: 'delivered',
    prUrl: `https://github.com/acme/app/pull/${prNumber}`,
    prNumber,
  });
  return build.order.slug;
};

describe('issue order sync in import procedure', () => {
  it('updates queued and blocked orders when issue fields change', async () => {
    const { call } = createTestApp();
    const first = await replyOf(
      call('POST', '/orders/import', {
        body: {
          orders: [
            baseOrder('blocked-item', 2, { priority: 'high' }),
            baseOrder('queued-item', 1, { priority: 'low' }),
          ],
        },
      }),
    );
    expect(first.status).toBe(200);
    expect(first.body).toEqual({
      code: 200,
      imported: 2,
      updated: 0,
      cancelled: 0,
      skipped: 0,
    });

    const claimed = await claimJob(call);
    expect(claimed.order.slug).toBe('blocked-item');
    await completeJob(call, claimed.job.id, {
      kind: 'blocked',
      reason: 'needs human input',
    });
    const esc = await claimJob(call);
    await completeJob(call, esc.job.id, {
      kind: 'escalated',
      issueUrl: null,
      draftPrUrl: null,
      warning: null,
    });
    expect((await getOrder(call, 'blocked-item')).status).toBe('blocked');

    const synced = await replyOf(
      call('POST', '/orders/import', {
        body: {
          orders: [
            baseOrder('queued-item', 1, {
              title: 'Updated queued',
              body: 'new body',
              priority: 'high',
            }),
            baseOrder('blocked-item', 2, {
              title: 'Updated blocked',
              body: 'updated blocked body',
              priority: 'high',
            }),
          ],
        },
      }),
    );

    expect(synced.status).toBe(200);
    expect(synced.body).toEqual({
      code: 200,
      imported: 0,
      updated: 2,
      cancelled: 0,
      skipped: 0,
    });
    expect(await getOrder(call, 'queued-item')).toMatchObject({
      title: 'Updated queued',
      body: 'new body',
      priority: 'high',
      status: 'queued',
    });
    expect(await getOrder(call, 'blocked-item')).toMatchObject({
      title: 'Updated blocked',
      body: 'updated blocked body',
      status: 'blocked',
    });
  });

  it('skips edits for running, delivered, and cancelled orders', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', {
      body: {
        orders: [
          baseOrder('shipped', 10, { priority: 'critical' }),
          baseOrder('in-flight', 11, { priority: 'high' }),
          baseOrder('cancelled-order', 12, { priority: 'low' }),
        ],
      },
    });
    expect(await deliverNext(call, 7)).toBe('shipped');
    const running = await claimJob(call);
    expect(running.order.slug).toBe('in-flight');
    await replyOf(call('POST', '/orders/cancelled-order/cancel'));

    const synced = await replyOf(
      call('POST', '/orders/import', {
        body: {
          orders: [
            baseOrder('shipped', 10, {
              title: 'Edited shipped',
              priority: 'critical',
            }),
            baseOrder('in-flight', 11, {
              title: 'Edited running',
              priority: 'high',
            }),
            baseOrder('cancelled-order', 12, {
              title: 'Edited cancelled',
              priority: 'low',
            }),
          ],
        },
      }),
    );

    expect(synced.status).toBe(200);
    expect(synced.body).toEqual({
      code: 200,
      imported: 0,
      updated: 0,
      cancelled: 0,
      skipped: 3,
    });
    expect((await getOrder(call, 'shipped')).title).toBe('Order shipped');
    expect((await getOrder(call, 'in-flight')).title).toBe('Order in-flight');
    expect((await getOrder(call, 'cancelled-order')).title).toBe(
      'Order cancelled-order',
    );
  });

  it('cancels queued orders and descendants for closed or unlabeled issues without touching running or delivered', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', {
      body: {
        orders: [
          baseOrder('shipped', 24, { priority: 'critical' }),
          baseOrder('in-flight', 23, { priority: 'high' }),
          baseOrder('parent-closed', 20, { priority: 'medium' }),
          baseOrder('child-queued', 21, { parentSlug: 'parent-closed' }),
          baseOrder('still-open', 22, { priority: 'low' }),
        ],
      },
    });
    expect(await deliverNext(call, 9)).toBe('shipped');
    const running = await claimJob(call);
    expect(running.order.slug).toBe('in-flight');

    const synced = await replyOf(
      call('POST', '/orders/import', {
        body: {
          orders: [baseOrder('still-open', 22, { priority: 'low' })],
          activeIssueNumbers: [22],
        },
      }),
    );

    expect(synced.status).toBe(200);
    expect(synced.body).toEqual({
      code: 200,
      imported: 0,
      updated: 0,
      cancelled: 2,
      skipped: 1,
    });
    expect((await getOrder(call, 'parent-closed')).status).toBe('cancelled');
    expect((await getOrder(call, 'child-queued')).status).toBe('cancelled');
    expect((await getOrder(call, 'still-open')).status).toBe('queued');
    expect((await getOrder(call, 'in-flight')).status).toBe('running');
    expect((await getOrder(call, 'shipped')).status).toBe('delivered');
  });

  it('cancels queued orders named in cancelIssueNumbers', async () => {
    const { call } = createTestApp();
    await call('POST', '/orders/import', {
      body: {
        orders: [baseOrder('cancel-me', 30), baseOrder('keep-me', 31)],
      },
    });

    const synced = await replyOf(
      call('POST', '/orders/import', {
        body: {
          orders: [],
          cancelIssueNumbers: [30],
        },
      }),
    );

    expect(synced.status).toBe(200);
    expect(synced.body).toEqual({
      code: 200,
      imported: 0,
      updated: 0,
      cancelled: 1,
      skipped: 0,
    });
    expect((await getOrder(call, 'cancel-me')).status).toBe('cancelled');
    expect((await getOrder(call, 'keep-me')).status).toBe('queued');
  });

  it('rejects editing a queued order to an unknown line', async () => {
    const { call } = createTestApp((path) =>
      path === '.genba/lines/standard.yml' ? STANDARD_LINE : undefined,
    );
    await call('POST', '/orders/import', {
      body: {
        orders: [baseOrder('queued-item', 40)],
      },
    });

    const synced = await replyOf(
      call('POST', '/orders/import', {
        body: {
          orders: [
            baseOrder('queued-item', 40, {
              title: 'Should not save',
              line: 'does-not-exist',
            }),
          ],
        },
      }),
    );

    expect(synced.status).toBe(422);
    expect(await getOrder(call, 'queued-item')).toMatchObject({
      title: 'Order queued-item',
      line: 'standard',
      status: 'queued',
    });
  });
});
