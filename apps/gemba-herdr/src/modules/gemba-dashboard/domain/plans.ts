import { HOST_LABEL_PREFIX } from './claim-labels.ts';
import type { InboxIssue, OrderItem } from './models.ts';

const DONE_STATUS_SET = new Set([
  'delivered',
  'merged',
  'closed',
  'cancelled',
  'known',
]);
const RUNNING_STATUS_SET = new Set(['running']);
const QUEUED_STATUS_SET = new Set(['queued', 'ready', 'updated', 'not_queued']);
const BLOCKED_STATUS_SET = new Set(['blocked', 'invalid']);

export type PlanGroupItem = {
  planId?: string | null;
  host?: string | null;
  status?: string | null;
  state?: string | null;
};

export type PlanCounts = {
  done: number;
  running: number;
  queued: number;
  blocked: number;
  total: number;
};

export type PlanGroup<T extends PlanGroupItem> = {
  planId: string;
  items: T[];
  counts: PlanCounts;
  ownerHost: string | null;
};

export type GroupedPlans<T extends PlanGroupItem> = {
  plans: PlanGroup<T>[];
  standalone: T[];
};

const parseJsonSafe = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const statusKeyOf = (item: PlanGroupItem): string =>
  item.status ?? item.state ?? '';

const computeCounts = (items: readonly PlanGroupItem[]): PlanCounts => {
  let done = 0;
  let running = 0;
  let queued = 0;
  let blocked = 0;
  for (const item of items) {
    const key = statusKeyOf(item);
    if (DONE_STATUS_SET.has(key)) done += 1;
    else if (RUNNING_STATUS_SET.has(key)) running += 1;
    else if (QUEUED_STATUS_SET.has(key)) queued += 1;
    else if (BLOCKED_STATUS_SET.has(key)) blocked += 1;
  }
  return { done, running, queued, blocked, total: items.length };
};

const resolveOwnerHost = (items: readonly PlanGroupItem[]): string | null => {
  for (const item of items) {
    const host = normalizeHost(item.host);
    if (host !== null) return host;
  }
  return null;
};

export const normalizeHost = (
  host: string | null | undefined,
): string | null => {
  if (typeof host !== 'string') return null;
  const trimmed = host.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.startsWith(HOST_LABEL_PREFIX)) {
    const stripped = trimmed.slice(HOST_LABEL_PREFIX.length).trim();
    return stripped.length > 0 ? stripped : null;
  }
  return trimmed;
};

export const isClaimedByOtherHost = (
  host: string | null | undefined,
  currentHost: string | null | undefined,
): boolean => {
  const normalizedHost = normalizeHost(host);
  const normalizedCurrent = normalizeHost(currentHost);
  if (normalizedHost === null || normalizedCurrent === null) return false;
  return normalizedHost !== normalizedCurrent;
};

export const groupByPlan = <T extends PlanGroupItem>(
  items: readonly T[],
): GroupedPlans<T> => {
  const byPlan = new Map<string, T[]>();
  const standalone: T[] = [];
  for (const item of items) {
    const rawPlanId = typeof item.planId === 'string' ? item.planId.trim() : '';
    if (rawPlanId.length === 0) {
      standalone.push(item);
      continue;
    }
    const existing = byPlan.get(rawPlanId);
    if (existing) existing.push(item);
    else byPlan.set(rawPlanId, [item]);
  }
  const plans: PlanGroup<T>[] = [];
  for (const [planId, groupItems] of byPlan) {
    plans.push({
      planId,
      items: groupItems,
      counts: computeCounts(groupItems),
      ownerHost: resolveOwnerHost(groupItems),
    });
  }
  return { plans, standalone };
};

export const computePlanSummary = (
  planId: string,
  allItems: readonly PlanGroupItem[],
): { counts: PlanCounts; ownerHost: string | null } => {
  const matching = allItems.filter(
    (item) => typeof item.planId === 'string' && item.planId.trim() === planId,
  );
  return {
    counts: computeCounts(matching),
    ownerHost: resolveOwnerHost(matching),
  };
};

export const resolveOrderHost = (
  order: OrderItem,
  inboxIssues: readonly InboxIssue[] | undefined,
  currentHost: string | null,
): string | null => {
  const direct = normalizeHost(order.host);
  if (direct !== null) return direct;
  if (inboxIssues) {
    const matched = inboxIssues.find(
      (issue) =>
        (typeof order.issueNumber === 'number' &&
          issue.issueNumber === order.issueNumber) ||
        issue.slug === order.slug,
    );
    const fromInbox = normalizeHost(matched?.host);
    if (fromInbox !== null) return fromInbox;
  }
  return normalizeHost(currentHost);
};

export const formatPlanImportNotice = (stdout: string): string => {
  const report = parseJsonSafe(stdout) as {
    planId?: string;
    host?: string;
    imported?: number;
    updated?: number;
    skipped?: number;
  } | null;
  if (!report || typeof report !== 'object') return 'Plan import ok';
  const imported = typeof report.imported === 'number' ? report.imported : 0;
  const updated = typeof report.updated === 'number' ? report.updated : 0;
  const parts = [`imported ${imported}`];
  if (updated > 0) parts.push(`updated ${updated}`);
  const prefix = report.planId ? `Plan ${report.planId}` : 'Plan';
  const hostSuffix = report.host ? ` on ${normalizeHost(report.host)}` : '';
  return `${prefix}${hostSuffix}: ${parts.join(', ')}`;
};

export const formatPlanUnlockNotice = (stdout: string): string => {
  const report = parseJsonSafe(stdout) as {
    planId?: string;
    issues?: unknown[];
  } | null;
  if (!report || typeof report !== 'object') return 'Plan unlocked';
  const count = Array.isArray(report.issues) ? report.issues.length : 0;
  const prefix = report.planId ? `Unlocked ${report.planId}` : 'Plan unlocked';
  return count > 0 ? `${prefix} (${count} issue(s))` : prefix;
};
