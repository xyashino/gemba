import { sortInboxIssues } from './format.ts';
import type {
  CellSummary,
  HistoryFilter,
  InboxIssue,
  KanbanColumnId,
  OrderItem,
} from './models.ts';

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

export const hasOpenPr = (
  order: Pick<OrderItem, 'prNumber' | 'prOutcome'>,
): boolean =>
  typeof order.prNumber === 'number' &&
  order.prNumber > 0 &&
  (order.prOutcome === undefined || order.prOutcome === 'open');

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
    if (order.status === 'delivered') {
      if (hasOpenPr(order)) {
        columns.delivered.push(order);
        activeCount += 1;
      } else {
        history.push(order);
      }
    } else if (isKanbanColumn(order.status)) {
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

export const awaitingInboxIssues = (
  issues: readonly InboxIssue[] | undefined,
): InboxIssue[] =>
  sortInboxIssues((issues ?? []).filter((issue) => issue.state !== 'known'));

export const queuedAwaitingLabel = (
  order: Pick<OrderItem, 'waitingOn'>,
  cells: readonly CellSummary[] | undefined,
): string => {
  if (order.waitingOn) {
    return `waiting on ${order.waitingOn.slug} (${order.waitingOn.status})`;
  }
  const hasIdleCell = (cells ?? []).some((cell) => cell.state === 'idle');
  return hasIdleCell ? 'awaiting' : 'awaiting cell';
};
