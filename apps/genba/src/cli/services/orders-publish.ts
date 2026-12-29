import { parseOrderIssue } from '@repo/line/order';
import type { ForgeIssueInput, ParsedOrder } from '@repo/line/order';
import { describeFindings, findSecrets } from '@repo/line/secrets';
import type { OrderFileEntry } from './orders-reader.ts';

export type PublishPlanCreate = {
  action: 'create';
  slug: string;
  title: string;
  file: string;
  order: ParsedOrder;
  parentSlug: string | null;
  parentIssueNumber: number | null;
};

export type PublishPlanSkip = {
  action: 'skip';
  slug: string;
  issueNumber: number;
  reason: string;
  file: string;
};

export type PublishPlanStep = PublishPlanCreate | PublishPlanSkip;

export type PublishPlan = {
  steps: PublishPlanStep[];
};

export type PlanOrdersPublishInput = {
  entries: readonly OrderFileEntry[];
  validLines: readonly string[];
  existingBySlug: ReadonlyMap<string, number>;
};

export class OrdersPublishError extends Error {}

const validateEntries = (
  entries: readonly OrderFileEntry[],
  validLines: readonly string[],
): Map<string, OrderFileEntry> => {
  const allowedLines = new Set(validLines);
  const bySlug = new Map<string, OrderFileEntry>();
  const availableLines = [...allowedLines].sort().join(', ') || 'none';

  for (const entry of entries) {
    const { order, file } = entry;
    if (bySlug.has(order.slug)) {
      throw new OrdersPublishError(`duplicate order slug "${order.slug}"`);
    }
    if (!allowedLines.has(order.line)) {
      throw new OrdersPublishError(
        `unknown line "${order.line}" in order "${order.slug}" (available: ${availableLines})`,
      );
    }
    if (order.parentSlug === order.slug) {
      throw new OrdersPublishError(
        `order "${order.slug}" cannot depend on itself`,
      );
    }
    const findings = findSecrets(file, `${order.title}\n${order.body}`);
    if (findings.length > 0) {
      throw new OrdersPublishError(
        `secret detected in order "${order.slug}": ${describeFindings(findings)}`,
      );
    }
    bySlug.set(order.slug, entry);
  }

  return bySlug;
};

const sortTopologically = (
  entries: readonly OrderFileEntry[],
  bySlug: ReadonlyMap<string, OrderFileEntry>,
  existingBySlug: ReadonlyMap<string, number>,
): OrderFileEntry[] => {
  const childrenByParent = new Map<string, OrderFileEntry[]>();
  const inDegree = new Map<string, number>();

  for (const entry of entries) {
    const { order } = entry;
    if (order.parentSlug === null) {
      inDegree.set(order.slug, 0);
      continue;
    }
    if (bySlug.has(order.parentSlug)) {
      inDegree.set(order.slug, 1);
      const siblings = childrenByParent.get(order.parentSlug) ?? [];
      siblings.push(entry);
      childrenByParent.set(order.parentSlug, siblings);
      continue;
    }
    if (existingBySlug.has(order.parentSlug)) {
      inDegree.set(order.slug, 0);
      continue;
    }
    throw new OrdersPublishError(
      `order "${order.slug}" depends on missing parent "${order.parentSlug}"`,
    );
  }

  const ready = entries
    .filter((entry) => inDegree.get(entry.order.slug) === 0)
    .sort((a, b) => a.order.slug.localeCompare(b.order.slug));
  const ordered: OrderFileEntry[] = [];

  while (ready.length > 0) {
    const current = ready.shift();
    if (current === undefined) break;
    ordered.push(current);
    const children = (childrenByParent.get(current.order.slug) ?? []).sort(
      (a, b) => a.order.slug.localeCompare(b.order.slug),
    );
    for (const child of children) {
      const next = (inDegree.get(child.order.slug) ?? 1) - 1;
      inDegree.set(child.order.slug, next);
      if (next === 0) {
        ready.push(child);
      }
    }
    ready.sort((a, b) => a.order.slug.localeCompare(b.order.slug));
  }

  if (ordered.length !== entries.length) {
    const visited = new Set(ordered.map((entry) => entry.order.slug));
    const stuck = entries
      .filter((entry) => !visited.has(entry.order.slug))
      .map((entry) => entry.order.slug)
      .sort();
    throw new OrdersPublishError(
      `order dependency cycle detected: ${stuck.join(', ')}`,
    );
  }

  return ordered;
};

export const validateOrdersForPublish = (
  entries: readonly OrderFileEntry[],
  validLines: readonly string[],
): Map<string, OrderFileEntry> => validateEntries(entries, validLines);

export const existingIssuesBySlugOf = (
  issues: readonly ForgeIssueInput[],
  defaultLine: string,
): Map<string, number> => {
  const bySlug = new Map<string, number>();
  for (const issue of issues) {
    try {
      const parsed = parseOrderIssue(issue, defaultLine);
      if (!bySlug.has(parsed.slug)) {
        bySlug.set(parsed.slug, issue.number);
      }
    } catch {
      continue;
    }
  }
  return bySlug;
};

export const planOrdersPublish = ({
  entries,
  validLines,
  existingBySlug,
}: PlanOrdersPublishInput): PublishPlan => {
  const bySlug = validateEntries(entries, validLines);
  const ordered = sortTopologically(entries, bySlug, existingBySlug);
  const steps: PublishPlanStep[] = ordered.map(({ file, order }) => {
    const existingIssue = existingBySlug.get(order.slug);
    if (existingIssue !== undefined) {
      return {
        action: 'skip',
        slug: order.slug,
        issueNumber: existingIssue,
        reason: 'already open',
        file,
      };
    }
    const parentIssueNumber =
      order.parentSlug === null
        ? null
        : (existingBySlug.get(order.parentSlug) ?? null);
    return {
      action: 'create',
      slug: order.slug,
      title: order.title,
      file,
      order,
      parentSlug: order.parentSlug,
      parentIssueNumber,
    };
  });
  return { steps };
};
