import { describe, expect, it } from 'vitest';
import {
  awaitingInboxIssues,
  filterHistoryOrders,
  hasOpenPr,
  partitionOrdersForBoard,
  queuedAwaitingLabel,
} from '../domain/board.ts';
import type { InboxIssue, OrderItem } from '../domain/models.ts';

const order = (
  slug: string,
  status: string,
  extra: Partial<OrderItem> = {},
): OrderItem => ({ slug, status, ...extra });

describe('board domain', () => {
  it('partitions active orders into kanban columns and finished orders into history newest-first', () => {
    const orders: OrderItem[] = [
      order('q-1', 'queued'),
      order('m-1', 'merged'),
      order('r-1', 'running'),
      order('b-1', 'blocked'),
      order('c-1', 'closed'),
      order('d-1', 'delivered', { prNumber: 42, prOutcome: 'open' }),
      order('x-1', 'cancelled'),
      order('q-2', 'queued'),
      order('m-2', 'merged'),
    ];

    const result = partitionOrdersForBoard(orders);

    expect(result.activeCount).toBe(5);
    expect(result.columns.queued.map((o) => o.slug)).toEqual(['q-2', 'q-1']);
    expect(result.columns.running.map((o) => o.slug)).toEqual(['r-1']);
    expect(result.columns.blocked.map((o) => o.slug)).toEqual(['b-1']);
    expect(result.columns.delivered.map((o) => o.slug)).toEqual(['d-1']);
    expect(result.history.map((o) => o.slug)).toEqual([
      'm-2',
      'x-1',
      'c-1',
      'm-1',
    ]);
  });

  it('ignores unknown statuses when partitioning orders', () => {
    const result = partitionOrdersForBoard([
      order('q-1', 'queued'),
      order('u-1', 'unknown'),
    ]);

    expect(result.activeCount).toBe(1);
    expect(result.columns.queued.map((o) => o.slug)).toEqual(['q-1']);
    expect(result.history).toEqual([]);
  });

  it('filters history orders by status without mutating input', () => {
    const history: OrderItem[] = [
      order('m-2', 'merged'),
      order('x-1', 'cancelled'),
      order('c-1', 'closed'),
      order('m-1', 'merged'),
    ];

    const all = filterHistoryOrders(history, 'all');
    expect(all.map((o) => o.slug)).toEqual(['m-2', 'x-1', 'c-1', 'm-1']);
    expect(all).not.toBe(history);
    expect(filterHistoryOrders(history, 'merged').map((o) => o.slug)).toEqual([
      'm-2',
      'm-1',
    ]);
    expect(filterHistoryOrders(history, 'closed').map((o) => o.slug)).toEqual([
      'c-1',
    ]);
    expect(
      filterHistoryOrders(history, 'cancelled').map((o) => o.slug),
    ).toEqual(['x-1']);
  });

  it('keeps only delivered orders with open PRs in Delivered and moves others to history', () => {
    const orders: OrderItem[] = [
      order('d-local', 'delivered', { prNumber: null, prOutcome: null }),
      order('d-merged', 'delivered', { prNumber: 10, prOutcome: 'merged' }),
      order('d-closed', 'delivered', { prNumber: 11, prOutcome: 'closed' }),
      order('d-open', 'delivered', { prNumber: 12, prOutcome: 'open' }),
      order('d-legacy-open', 'delivered', { prNumber: 13 }),
      order('q-1', 'queued'),
      order('m-1', 'merged'),
    ];

    const result = partitionOrdersForBoard(orders);

    expect(hasOpenPr(orders[0]!)).toBe(false);
    expect(hasOpenPr(orders[1]!)).toBe(false);
    expect(hasOpenPr(orders[2]!)).toBe(false);
    expect(hasOpenPr(orders[3]!)).toBe(true);
    expect(hasOpenPr(orders[4]!)).toBe(true);
    expect(result.activeCount).toBe(3);
    expect(result.columns.delivered.map((o) => o.slug)).toEqual([
      'd-legacy-open',
      'd-open',
    ]);
    expect(result.columns.queued.map((o) => o.slug)).toEqual(['q-1']);
    expect(result.history.map((o) => o.slug)).toEqual([
      'm-1',
      'd-closed',
      'd-merged',
      'd-local',
    ]);
    expect(
      filterHistoryOrders(result.history, 'delivered').map((o) => o.slug),
    ).toEqual(['d-closed', 'd-merged', 'd-local']);
  });

  it('filters out known inbox issues and sorts awaiting issues', () => {
    const issues: InboxIssue[] = [
      {
        issueNumber: 1,
        issueUrl: 'https://github.com/xyashino/gemba/issues/1',
        slug: 'done',
        state: 'known',
      },
      {
        issueNumber: 2,
        issueUrl: 'https://github.com/xyashino/gemba/issues/2',
        slug: 'bad',
        state: 'invalid',
        error: 'bad',
      },
      {
        issueNumber: 3,
        issueUrl: 'https://github.com/xyashino/gemba/issues/3',
        slug: 'later',
        state: 'not_queued',
      },
      {
        issueNumber: 4,
        issueUrl: 'https://github.com/xyashino/gemba/issues/4',
        slug: 'next',
        state: 'ready',
      },
    ];

    expect(awaitingInboxIssues(issues).map((i) => i.slug)).toEqual([
      'next',
      'bad',
      'later',
    ]);
  });

  it('formats queued awaiting badge based on parent wait and idle cells', () => {
    expect(
      queuedAwaitingLabel(
        { waitingOn: { slug: 'parent-order', status: 'running' } },
        [{ cellId: 'cell-1', state: 'idle' }],
      ),
    ).toBe('waiting on parent-order (running)');
    expect(
      queuedAwaitingLabel({}, [{ cellId: 'cell-1', state: 'working' }]),
    ).toBe('awaiting cell');
    expect(queuedAwaitingLabel({}, [])).toBe('awaiting cell');
    expect(queuedAwaitingLabel({}, [{ cellId: 'cell-1', state: 'idle' }])).toBe(
      'awaiting',
    );
  });
});
