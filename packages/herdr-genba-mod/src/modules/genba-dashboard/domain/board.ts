import type { HistoryFilter, KanbanColumnId, OrderItem } from './models.ts';

const HISTORY_STATUS_SET = new Set<string>(['merged', 'closed', 'cancelled']);

export type BoardPartition = {
  activeCount: number;
  columns: Record<KanbanColumnId, OrderItem[]>;
  history: OrderItem[];
};

const isKanbanColumn = (status: string): status is KanbanColumnId =>
  status === 'queued' ||
  status === 'running' ||
  status === 'blocked' ||
  status === 'delivered';

export const partitionOrdersForBoard = (
  orders: readonly OrderItem[],
): BoardPartition => {
  const columns: Record<KanbanColumnId, OrderItem[]> = {
    queued: [],
    running: [],
    blocked: [],
    delivered: [],
  };
  const history: OrderItem[] = [];
  let activeCount = 0;

  for (let i = orders.length - 1; i >= 0; i -= 1) {
    const order = orders[i];
    if (!order) continue;
    if (isKanbanColumn(order.status)) {
      columns[order.status].push(order);
      activeCount += 1;
    } else if (HISTORY_STATUS_SET.has(order.status)) {
      history.push(order);
    }
  }

  return { activeCount, columns, history };
};

export const filterHistoryOrders = (
  history: readonly OrderItem[],
  filter: HistoryFilter,
): OrderItem[] =>
  filter === 'all'
    ? history.slice()
    : history.filter((order) => order.status === filter);
