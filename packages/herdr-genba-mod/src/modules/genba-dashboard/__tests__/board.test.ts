import { describe, expect, it } from 'vitest';
import {
  awaitingInboxFiles,
  filterHistoryOrders,
  partitionOrdersForBoard,
  queuedAwaitingLabel,
} from '../domain/board.ts';
import type { InboxFile, OrderItem } from '../domain/models.ts';

const order = (slug: string, status: string): OrderItem => ({ slug, status });

describe('board domain', () => {
  it('partitions active orders into kanban columns and finished orders into history newest-first', () => {
    const orders: OrderItem[] = [
      order('q-1', 'queued'),
      order('m-1', 'merged'),
      order('r-1', 'running'),
      order('b-1', 'blocked'),
      order('c-1', 'closed'),
      order('d-1', 'delivered'),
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

  it('filters archived history orders by status without mutating input', () => {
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

  it('moves archived delivered orders from board columns into history without touching active non-delivered orders', () => {
    const orders: OrderItem[] = [
      order('d-1', 'delivered'),
      order('d-2', 'delivered'),
      order('q-1', 'queued'),
      order('r-1', 'running'),
      order('m-1', 'merged'),
    ];

    const result = partitionOrdersForBoard(orders, ['d-1', 'q-1', 'r-1']);

    expect(result.activeCount).toBe(3);
    expect(result.columns.delivered.map((o) => o.slug)).toEqual(['d-2']);
    expect(result.columns.queued.map((o) => o.slug)).toEqual(['q-1']);
    expect(result.columns.running.map((o) => o.slug)).toEqual(['r-1']);
    expect(result.history.map((o) => o.slug)).toEqual(['m-1', 'd-1']);
    expect(
      filterHistoryOrders(result.history, 'delivered').map((o) => o.slug),
    ).toEqual(['d-1']);
  });

  it('filters out known inbox files and sorts awaiting files', () => {
    const files: InboxFile[] = [
      { path: 'orders/done.md', slug: 'done', state: 'known' },
      { path: 'orders/bad.md', slug: 'bad', state: 'invalid', error: 'bad' },
      { path: 'orders/later.md', slug: 'later', state: 'not_queued' },
      { path: 'orders/next.md', slug: 'next', state: 'ready' },
    ];

    expect(awaitingInboxFiles(files).map((f) => f.slug)).toEqual([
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
