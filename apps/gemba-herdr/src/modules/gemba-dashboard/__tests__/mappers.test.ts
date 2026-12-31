import { describe, expect, it } from 'vitest';
import { ACTIVITY_LIMIT } from '../configuration/constraints.ts';
import {
  errorOutputOf,
  parseChecksMap,
  parseCreatedOrder,
  parseFirstRebaseEntry,
  parseOpenPrs,
  parsePrView,
  parseServerHost,
  parseSnapshot,
} from '../integration/mappers.ts';

describe('dashboard integration mappers', () => {
  it('prefers stderr and stdout over fallback message', () => {
    expect(errorOutputOf('out', 'err ', 'fallback')).toBe('err out');
    expect(errorOutputOf('  ', '', 'fallback')).toBe('fallback');
  });

  it('maps checks array by order slug and ignores malformed payloads', () => {
    const map = parseChecksMap(
      JSON.stringify([
        { slug: 'order-a', state: 'passing' },
        { slug: 'order-b', state: 'failing' },
      ]),
    );
    expect(map).toEqual({
      'order-a': { slug: 'order-a', state: 'passing' },
      'order-b': { slug: 'order-b', state: 'failing' },
    });
    expect(parseChecksMap('invalid')).toBeNull();
  });

  it('parses PR view, created order, and first rebase entry safely', () => {
    expect(parsePrView(JSON.stringify({ checks: {} }))).toBeNull();
    expect(
      parsePrView(
        JSON.stringify({ pr: { number: 12, title: 'Fix', state: 'open' } }),
      )?.pr.number,
    ).toBe(12);
    expect(
      parseCreatedOrder(
        JSON.stringify({
          issueNumber: 55,
          issueUrl: 'https://github.com/xyashino/gemba/issues/55',
          slug: 'new-slug',
        }),
      ),
    ).toEqual({
      issueNumber: 55,
      issueUrl: 'https://github.com/xyashino/gemba/issues/55',
      slug: 'new-slug',
    });
    expect(parseCreatedOrder(JSON.stringify({ slug: 'new-slug' }))).toEqual({
      issueNumber: null,
      issueUrl: null,
      slug: 'new-slug',
    });
    expect(parseCreatedOrder('{}')).toBeNull();
    expect(
      parseFirstRebaseEntry(
        JSON.stringify({ entries: [{ status: 'failed', reason: 'conflict' }] }),
      ),
    ).toEqual({ status: 'failed', reason: 'conflict' });
  });

  it('parses unchanged and full snapshot payloads and rejects invalid JSON', () => {
    expect(parseSnapshot('not-json')).toBeNull();
    expect(parseSnapshot(JSON.stringify({ queue: {} }))).toBeNull();
    expect(parseSnapshot(JSON.stringify({ unchanged: true, seq: 7 }))).toEqual({
      unchanged: true,
      seq: 7,
    });
    expect(
      parseSnapshot(
        JSON.stringify({
          version: '0.2.0 (abc)\n',
          seq: 12,
          queue: { desired: 2, cells: [], orders: [] },
          inbox: { lines: ['standard'], issues: [] },
          incidents: [{ id: 'inc-1' }],
          stats: { totals: { orders: 3 } },
          activity: [
            {
              timestamp: '2026-12-28T10:00:00.000Z',
              kind: 'order_created',
              cellId: 'cell_1',
              summary: 'created',
            },
            { bad: true },
          ],
        }),
      ),
    ).toEqual({
      unchanged: false,
      version: '0.2.0 (abc)',
      seq: 12,
      queue: { desired: 2, cells: [], orders: [] },
      inbox: { lines: ['standard'], issues: [] },
      incidents: [{ id: 'inc-1' }],
      stats: { totals: { orders: 3 } },
      activity: [
        {
          timestamp: '2026-12-28T10:00:00.000Z',
          kind: 'order_created',
          cellId: 'cell_1',
          summary: 'created',
        },
      ],
    });
  });

  it('adapts raw Factory /api/v1/snapshot payload with health and orders into queue', () => {
    expect(
      parseSnapshot(
        JSON.stringify({
          code: 200,
          unchanged: false,
          seq: 42,
          health: {
            repoRoot: '/repo',
            pid: 123,
            eventSeq: 42,
            desired: 1,
            cells: [{ id: 'cell_1', state: 'idle' }],
          },
          orders: [{ slug: 'ord-1', status: 'queued' }],
          incidents: [],
          stats: { totals: { orders: 1 } },
          inbox: { lines: ['default'], issues: [] },
        }),
      ),
    ).toEqual({
      unchanged: false,
      version: null,
      seq: 42,
      queue: {
        desired: 1,
        cells: [{ id: 'cell_1', state: 'idle' }],
        orders: [{ slug: 'ord-1', status: 'queued' }],
      },
      inbox: { lines: ['default'], issues: [] },
      incidents: [],
      stats: { totals: { orders: 1 } },
    });
  });

  it('normalizes FactoryEvent entries inside snapshot activity arrays', () => {
    const parsed = parseSnapshot(
      JSON.stringify({
        seq: 15,
        health: { desired: 1, cells: [] },
        orders: [],
        activity: [
          {
            type: 'job_started',
            at: '2026-12-31T10:00:00.000Z',
            order: 'fix-live',
            station: 'build',
            detail: 'attempt 1 on cell_2',
          },
          {
            type: 'cells',
            at: '2026-12-31T10:01:00.000Z',
            detail: '1/1',
          },
          { bad: true },
        ],
      }),
    );

    expect(parsed?.unchanged).toBe(false);
    if (!parsed || parsed.unchanged) return;
    expect(parsed.activity).toEqual([
      {
        timestamp: '2026-12-31T10:00:00.000Z',
        kind: 'job_started',
        orderSlug: 'fix-live',
        cellId: 'cell_2',
        stationId: 'build',
        summary: 'attempt 1 on cell_2',
      },
      {
        timestamp: '2026-12-31T10:01:00.000Z',
        kind: 'cells',
        cellId: 'factory',
        summary: '1/1',
      },
    ]);
  });

  it('caps snapshot activity arrays to ACTIVITY_LIMIT', () => {
    const rawActivity = Array.from(
      { length: ACTIVITY_LIMIT + 15 },
      (_, idx) => ({
        type: 'agent',
        at: `2026-12-31T10:${String(idx % 60).padStart(2, '0')}:00.000Z`,
        order: `ord-${idx}`,
        detail: `event-${idx}`,
      }),
    );
    const parsed = parseSnapshot(
      JSON.stringify({
        seq: 99,
        health: { desired: 1, cells: [] },
        orders: [],
        activity: rawActivity,
      }),
    );

    expect(parsed?.unchanged).toBe(false);
    if (!parsed || parsed.unchanged) return;
    expect(parsed.activity).toHaveLength(ACTIVITY_LIMIT);
    expect(parsed.activity?.[0]?.summary).toBe('event-0');
    expect(parsed.activity?.[ACTIVITY_LIMIT - 1]?.summary).toBe(
      `event-${ACTIVITY_LIMIT - 1}`,
    );
  });

  it('parses server host and inbox planId and host fields', () => {
    expect(
      parseServerHost(JSON.stringify({ status: 'running', host: 'vps-eu' })),
    ).toBe('vps-eu');
    expect(
      parseServerHost(
        JSON.stringify({ status: 'running', host: 'genba:host:local' }),
      ),
    ).toBe('local');
    expect(parseServerHost(JSON.stringify({ status: 'stopped' }))).toBeNull();
    expect(parseServerHost('invalid')).toBeNull();

    const parsed = parseSnapshot(
      JSON.stringify({
        seq: 9,
        health: { desired: 1, cells: [], host: 'vps-eu' },
        orders: [{ slug: 'ord-1', status: 'queued', planId: 'plan-x' }],
        inbox: {
          lines: ['default'],
          issues: [
            {
              issueNumber: 14,
              slug: 'ord-1',
              state: 'ready',
              planId: 'plan-x',
              host: 'genba:host:vps-eu',
            },
          ],
        },
      }),
    );

    expect(parsed?.unchanged).toBe(false);
    if (!parsed || parsed.unchanged) return;
    expect(parsed.host).toBe('vps-eu');
    expect(parsed.inbox?.issues?.[0]).toMatchObject({
      issueNumber: 14,
      planId: 'plan-x',
      host: 'vps-eu',
    });
  });

  it('parses open PR list rows and drops invalid entries', () => {
    expect(parseOpenPrs('not-json')).toBeNull();
    expect(parseOpenPrs(JSON.stringify({ items: [] }))).toBeNull();

    const parsed = parseOpenPrs(
      JSON.stringify([
        {
          number: 12,
          url: 'https://github.com/xyashino/gemba/pull/12',
          title: 'Order PR',
          state: 'open',
          isDraft: true,
          mergeable: 'mergeable',
          headBranch: 'feat/order',
          baseBranch: 'main',
          updatedAt: '2026-12-31T00:00:00Z',
          orderSlug: 'my-order',
          orderStatus: 'delivered',
        },
        {
          number: 15,
          url: '',
          title: 'Human PR',
          state: 'open',
          isDraft: false,
          mergeable: 'conflicting',
          headBranch: 'patch-1',
          baseBranch: 'main',
          updatedAt: '2026-12-31T01:00:00Z',
          orderSlug: null,
          orderStatus: null,
        },
        { number: 0, title: 'Invalid zero', state: 'open' },
        { number: 16, state: 'open' },
        null,
      ]),
    );

    expect(parsed).toEqual([
      {
        number: 12,
        url: 'https://github.com/xyashino/gemba/pull/12',
        title: 'Order PR',
        state: 'open',
        isDraft: true,
        mergeable: 'mergeable',
        headBranch: 'feat/order',
        baseBranch: 'main',
        updatedAt: '2026-12-31T00:00:00Z',
        orderSlug: 'my-order',
        orderStatus: 'delivered',
      },
      {
        number: 15,
        url: null,
        title: 'Human PR',
        state: 'open',
        isDraft: false,
        mergeable: 'conflicting',
        headBranch: 'patch-1',
        baseBranch: 'main',
        updatedAt: '2026-12-31T01:00:00Z',
        orderSlug: null,
        orderStatus: null,
      },
    ]);
  });
});
