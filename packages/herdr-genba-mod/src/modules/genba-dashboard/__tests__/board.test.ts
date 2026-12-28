import { describe, expect, it } from 'vitest';
import {
  filterHistoryOrders,
  partitionOrdersForBoard,
} from '../domain/board.ts';
import type { OrderItem } from '../domain/models.ts';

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
});
