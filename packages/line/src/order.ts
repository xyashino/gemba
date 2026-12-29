import { slugSchema } from '@repo/contract-kit/fields';
import { orderPrioritySchema, orderTypeSchema } from '@repo/contracts/enums';
import type { OrderPriority, OrderType } from '@repo/contracts/enums';
import { parse } from 'yaml';
import { z } from 'zod';

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/;
const HEADING = /^#\s+(.+?)\s*$/m;
const ISSUE_REF = /^#(\d+)$/;
const MAX_ISSUE_SLUG_LENGTH = 60;

const issueRefSchema = z.union([
  slugSchema,
  z.string().trim().regex(ISSUE_REF, 'must be a slug or #<issue-number>'),
  z.number().int().positive(),
]);

const frontmatterSchema = z.object({
  title: z.string().trim().min(1).optional(),
  slug: slugSchema.optional(),
  line: z.string().trim().min(1).optional(),
  type: orderTypeSchema.optional(),
  priority: orderPrioritySchema.default('medium'),
  depends_on: issueRefSchema.optional(),
  parent: issueRefSchema.optional(),
  plan: z.string().trim().min(1).optional(),
  status: z.string().trim().min(1).optional(),
});

export type ParsedOrder = {
  slug: string;
  title: string;
  body: string;
  line: string;
  type: OrderType | null;
  priority: OrderPriority;
  parentSlug: string | null;
  planId: string | null;
  status: string;
  issueNumber?: number | null;
  issueUrl?: string | null;
};

export type ForgeIssueInput = {
  number: number;
  url: string;
  title: string;
  body: string;
};

export type ParsedIssueOrder = ParsedOrder & {
  issueNumber: number;
  issueUrl: string;
  parentRef: string | null;
};

export type OrderDag = {
  ordered: ParsedOrder[];
  roots: ParsedOrder[];
  childrenByParent: Map<string, ParsedOrder[]>;
};

const parseIssueRefNumber = (raw: string | number): number | null => {
  if (typeof raw === 'number')
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  const match = ISSUE_REF.exec(raw.trim());
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
};

const extractFrontmatter = (
  source: string,
): { meta: z.infer<typeof frontmatterSchema>; body: string } => {
  const normalized = source.replaceAll('\r\n', '\n');
  const match = FRONTMATTER.exec(normalized);
  const meta = frontmatterSchema.parse(
    match ? (parse(match[1] ?? '') ?? {}) : {},
  );
  const body = (match ? (match[2] ?? '') : normalized).trim();
  return { meta, body };
};

export const slugifyIssueTitle = (
  issueNumber: number,
  title: string,
): string => {
  const prefix = `${issueNumber}-`;
  const slugified = title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');
  if (slugified === '') return `${issueNumber}`;
  const available = Math.max(0, MAX_ISSUE_SLUG_LENGTH - prefix.length);
  const trimmed = slugified.slice(0, available).replaceAll(/-+$/g, '');
  return trimmed === '' ? `${issueNumber}` : `${prefix}${trimmed}`;
};

export const orderSlugOf = (raw: string): string | null => {
  const parsed = slugSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
};

export const parseOrderIssue = (
  issue: ForgeIssueInput,
  defaultLine = 'standard',
  knownSlugsByIssue?: ReadonlyMap<number, string>,
): ParsedIssueOrder => {
  const { meta, body } = extractFrontmatter(issue.body);
  const slug = slugSchema.parse(
    meta.slug ?? slugifyIssueTitle(issue.number, issue.title),
  );
  const title = meta.title ?? (issue.title.trim() || slug);
  const rawParent = meta.depends_on ?? meta.parent;
  let parentSlug: string | null = null;
  let parentRef: string | null = null;
  if (rawParent !== undefined) {
    const refNumber = parseIssueRefNumber(rawParent);
    if (refNumber !== null) {
      const resolved = knownSlugsByIssue?.get(refNumber);
      if (resolved !== undefined) {
        parentSlug = resolved;
      } else {
        parentRef = `#${refNumber}`;
      }
    } else {
      parentSlug = slugSchema.parse(rawParent);
    }
  }
  return {
    slug,
    title,
    body,
    line: meta.line ?? defaultLine,
    type: meta.type ?? null,
    priority: meta.priority,
    parentSlug,
    parentRef,
    planId: meta.plan ?? null,
    status: meta.status ?? 'queued',
    issueNumber: issue.number,
    issueUrl: issue.url,
  };
};

export const resolveIssueOrderRefs = (
  orders: readonly ParsedIssueOrder[],
  knownSlugsByIssue?: ReadonlyMap<number, string>,
): ParsedIssueOrder[] => {
  const byIssue = new Map<number, string>(knownSlugsByIssue);
  for (const order of orders) {
    byIssue.set(order.issueNumber, order.slug);
  }
  return orders.map((order) => {
    if (order.parentRef === null) return order;
    const refNumber = parseIssueRefNumber(order.parentRef);
    const resolved = refNumber === null ? undefined : byIssue.get(refNumber);
    if (resolved === undefined) {
      throw new Error(
        `order "${order.slug}" depends on missing issue "${order.parentRef}"`,
      );
    }
    return { ...order, parentSlug: resolved, parentRef: null };
  });
};

export const parseOrderMarkdown = (
  rawSlug: string,
  source: string,
  defaultLine = 'standard',
): ParsedOrder => {
  const slug = slugSchema.parse(rawSlug);
  const { meta, body } = extractFrontmatter(source);
  const title = meta.title ?? HEADING.exec(body)?.[1] ?? slug;
  const rawParent = meta.depends_on ?? meta.parent;
  const parentSlug =
    rawParent === undefined ? null : slugSchema.parse(String(rawParent));

  return {
    slug,
    title,
    body,
    line: meta.line ?? defaultLine,
    type: meta.type ?? null,
    priority: meta.priority,
    parentSlug,
    planId: meta.plan ?? null,
    status: meta.status ?? 'queued',
  };
};

export const resolveOrderDag = (orders: readonly ParsedOrder[]): OrderDag => {
  const bySlug = new Map<string, ParsedOrder>();
  for (const order of orders) {
    if (bySlug.has(order.slug)) {
      throw new Error(`duplicate order slug "${order.slug}"`);
    }
    bySlug.set(order.slug, order);
  }

  const childrenByParent = new Map<string, ParsedOrder[]>();
  const roots: ParsedOrder[] = [];

  for (const order of orders) {
    if (order.parentSlug === null) {
      roots.push(order);
      continue;
    }
    if (order.parentSlug === order.slug) {
      throw new Error(`order "${order.slug}" cannot depend on itself`);
    }
    if (!bySlug.has(order.parentSlug)) {
      throw new Error(
        `order "${order.slug}" depends on missing parent "${order.parentSlug}"`,
      );
    }
    const siblings = childrenByParent.get(order.parentSlug) ?? [];
    siblings.push(order);
    childrenByParent.set(order.parentSlug, siblings);
  }

  const ordered: ParsedOrder[] = [];
  const visited = new Set<string>();
  const queue = [...roots];

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    visited.add(current.slug);
    ordered.push(current);
    for (const child of childrenByParent.get(current.slug) ?? []) {
      queue.push(child);
    }
  }

  if (visited.size !== orders.length) {
    const stuck = orders
      .filter((order) => !visited.has(order.slug))
      .map((order) => order.slug);
    throw new Error(`order dependency cycle detected: ${stuck.join(', ')}`);
  }

  return { ordered, roots, childrenByParent };
};
