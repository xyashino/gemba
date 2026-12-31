import { sortInboxIssues } from './format.ts';
import type {
  CellSummary,
  HistoryFilter,
  InboxIssue,
  KanbanColumnId,
  OpenPrItem,
  OrderItem,
} from './models.ts';
import { isClaimedByOtherHost, normalizeHost } from './plans.ts';

const HISTORY_STATUS_SET = new Set<string>(['merged', 'closed', 'cancelled']);

export type BoardPartition = {
  activeCount: number;
  columns: Record<KanbanColumnId, OrderItem[]>;
  history: OrderItem[];
};

export type BuildBoardInput = {
  inboxIssues?: readonly InboxIssue[];
  localOrders?: readonly OrderItem[];
  openPrs?: readonly OpenPrItem[];
  currentHost?: string | null;
};

const isKanbanColumn = (status: string): status is KanbanColumnId =>
  status === 'queued' ||
  status === 'running' ||
  status === 'blocked' ||
  status === 'delivered';

const isActiveIssueStatus = (
  status: string | null | undefined,
): status is 'queued' | 'running' | 'blocked' =>
  status === 'queued' || status === 'running' || status === 'blocked';

const findLocalOrder = (
  issue: InboxIssue,
  byIssue: ReadonlyMap<number, OrderItem>,
  bySlug: ReadonlyMap<string, OrderItem>,
): OrderItem | undefined =>
  byIssue.get(issue.issueNumber) ?? bySlug.get(issue.slug);

const mergeIssueWithLocal = (
  issue: InboxIssue,
  status: 'queued' | 'running' | 'blocked',
  local: OrderItem | undefined,
  currentHost: string | null | undefined,
): OrderItem => {
  const issueHost = normalizeHost(issue.host);
  const foreign = isClaimedByOtherHost(issueHost, currentHost);
  const useLocal = local !== undefined && !foreign;
  return {
    slug: useLocal ? local.slug : issue.slug || String(issue.issueNumber),
    status,
    title: issue.title ?? (useLocal ? local.title : undefined),
    line: issue.line ?? (useLocal ? local.line : undefined),
    priority: issue.priority ?? (useLocal ? local.priority : undefined),
    issueNumber: issue.issueNumber,
    issueUrl: issue.issueUrl ?? (useLocal ? local.issueUrl : null),
    prNumber: useLocal ? (local.prNumber ?? null) : null,
    prUrl: useLocal ? (local.prUrl ?? null) : null,
    prOutcome: useLocal ? (local.prOutcome ?? null) : null,
    waitingOn: useLocal ? (local.waitingOn ?? null) : null,
    planId: issue.planId ?? (useLocal ? local.planId : null) ?? null,
    host: issueHost ?? (useLocal ? normalizeHost(local.host) : null),
    body: (useLocal ? local.body : undefined) ?? issue.body ?? undefined,
    isForeignIssue: foreign,
  };
};

const mergeOpenPr = (
  pr: OpenPrItem,
  localOrders: readonly OrderItem[],
  localBySlug: ReadonlyMap<string, OrderItem>,
  inboxByIssue: ReadonlyMap<number, InboxIssue>,
  inboxBySlug: ReadonlyMap<string, InboxIssue>,
): OrderItem => {
  const local =
    localOrders.find((order) => order.prNumber === pr.number) ??
    (pr.orderSlug ? localBySlug.get(pr.orderSlug) : undefined);
  const inbox =
    (typeof local?.issueNumber === 'number'
      ? inboxByIssue.get(local.issueNumber)
      : undefined) ??
    (pr.orderSlug ? inboxBySlug.get(pr.orderSlug) : undefined) ??
    (local ? inboxBySlug.get(local.slug) : undefined);
  const isExternalPr = !pr.orderSlug && !local;
  const slug = local?.slug ?? pr.orderSlug ?? inbox?.slug ?? `pr-${pr.number}`;
  return {
    slug,
    status: 'delivered',
    title: pr.title,
    line: local?.line ?? inbox?.line ?? undefined,
    priority: local?.priority ?? inbox?.priority ?? undefined,
    issueNumber: local?.issueNumber ?? inbox?.issueNumber ?? null,
    issueUrl: local?.issueUrl ?? inbox?.issueUrl ?? null,
    prNumber: pr.number,
    prUrl: pr.url ?? local?.prUrl ?? null,
    prOutcome: 'open',
    planId: local?.planId ?? inbox?.planId ?? null,
    host: normalizeHost(inbox?.host) ?? normalizeHost(local?.host) ?? null,
    body: local?.body ?? inbox?.body ?? undefined,
    isDraft: pr.isDraft,
    mergeable: pr.mergeable,
    isExternalPr,
  };
};

const pushUnique = (
  target: OrderItem[],
  seenSlugs: Set<string>,
  item: OrderItem,
): void => {
  if (seenSlugs.has(item.slug)) return;
  seenSlugs.add(item.slug);
  target.push(item);
};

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

export const buildBoardColumns = ({
  inboxIssues = [],
  localOrders = [],
  openPrs = [],
  currentHost = null,
}: BuildBoardInput): BoardPartition => {
  const columns: Record<KanbanColumnId, OrderItem[]> = {
    queued: [],
    running: [],
    blocked: [],
    delivered: [],
  };
  const localPartition = partitionOrdersForBoard(localOrders);
  const localByIssue = new Map<number, OrderItem>();
  const localBySlug = new Map<string, OrderItem>();
  for (const order of localOrders) {
    if (typeof order.issueNumber === 'number') {
      localByIssue.set(order.issueNumber, order);
    }
    localBySlug.set(order.slug, order);
  }
  const inboxByIssue = new Map<number, InboxIssue>();
  const inboxBySlug = new Map<string, InboxIssue>();
  for (const issue of inboxIssues) {
    inboxByIssue.set(issue.issueNumber, issue);
    if (issue.slug) inboxBySlug.set(issue.slug, issue);
  }

  const seenByCol: Record<KanbanColumnId, Set<string>> = {
    queued: new Set<string>(),
    running: new Set<string>(),
    blocked: new Set<string>(),
    delivered: new Set<string>(),
  };

  for (const issue of inboxIssues) {
    if (!isActiveIssueStatus(issue.status)) continue;
    const local = findLocalOrder(issue, localByIssue, localBySlug);
    const merged = mergeIssueWithLocal(issue, issue.status, local, currentHost);
    pushUnique(columns[issue.status], seenByCol[issue.status], merged);
  }

  const seenPrNumbers = new Set<number>();
  for (const pr of openPrs) {
    if (pr.state !== 'open') continue;
    if (seenPrNumbers.has(pr.number)) continue;
    const merged = mergeOpenPr(
      pr,
      localOrders,
      localBySlug,
      inboxByIssue,
      inboxBySlug,
    );
    seenPrNumbers.add(pr.number);
    pushUnique(columns.delivered, seenByCol.delivered, merged);
  }

  for (const colId of ['queued', 'running', 'blocked'] as const) {
    for (const order of localPartition.columns[colId]) {
      if (order.issueNumber == null) {
        pushUnique(columns[colId], seenByCol[colId], order);
      }
    }
  }

  for (const order of localPartition.columns.delivered) {
    if (
      typeof order.prNumber === 'number' &&
      seenPrNumbers.has(order.prNumber)
    ) {
      continue;
    }
    if (typeof order.prNumber === 'number') {
      seenPrNumbers.add(order.prNumber);
    }
    pushUnique(columns.delivered, seenByCol.delivered, order);
  }

  const activeCount =
    columns.queued.length +
    columns.running.length +
    columns.blocked.length +
    columns.delivered.length;

  return { activeCount, columns, history: localPartition.history };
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
  sortInboxIssues(
    (issues ?? []).filter((issue) => !issue.status && issue.state !== 'known'),
  );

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
