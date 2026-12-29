import {
  ORDER_PRIORITIES,
  ORDER_TYPES,
  orderPrioritySchema,
  orderTypeSchema,
} from '@repo/contracts/enums';
import type { OrderPriority, OrderType } from '@repo/contracts/enums';
import { importOrdersContract } from '@repo/contracts/orders.contract';
import {
  orderSlugOf,
  parseOrderIssue,
  resolveIssueOrderRefs,
} from '@repo/line/order';
import type { ParsedIssueOrder, ParsedOrder } from '@repo/line/order';
import type { LoopbackApiPort } from '@repo/cell/ports/loopback-api.port';
import { stringify } from 'yaml';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import {
  CliError,
  manifestOf,
  onSignalOf,
  readStdinOf,
  repoRootOf,
} from '../context.ts';
import { ensureDaemon, findDaemon, requireDaemon } from '../daemon-link.ts';
import { listLineNames } from '../fs.ts';
import { table } from '../output.ts';
import { allOrders, orderDetailOf } from '../services/factory-queries.ts';
import type { OrderSummary } from '../services/factory-queries.ts';

const POLL_MS = 500;
const INTERRUPTED_EXIT = 130;
const SETTLED = ['delivered', 'merged', 'blocked', 'closed', 'cancelled'];
const DEFAULT_QUEUE_SINCE = '7d';
const DEFAULT_QUEUE_LIMIT = 5;
const POSITIVE_INT_RE = /^\d+$/;
const ISSUE_NUMBER_RE = /^#?(\d+)$/;
const LINE_BREAK_RE = /[\r\n]/;
const ORDER_LABEL_COLOR = '0075CA';
const ORDER_LABEL_DESCRIPTION = 'Genba work order';
const EDITABLE_STATUSES = new Set(['queued', 'blocked']);

export type QueueOptions = {
  json: boolean;
  since?: string;
  until?: string;
  limit?: string;
  all?: boolean;
};

export type InboxState =
  'ready' | 'known' | 'updated' | 'not_queued' | 'invalid';

export type InboxItem = {
  issueNumber: number;
  issueUrl: string;
  slug: string;
  title: string | null;
  line: string | null;
  priority: OrderPriority | null;
  parentSlug: string | null;
  status: string | null;
  body: string | null;
  state: InboxState;
  error: string | null;
};

export type InboxResult = {
  daemonRunning: boolean;
  lines: string[];
  label: string;
  issues: InboxItem[];
};

export type CreateOptions = {
  title?: string;
  slug?: string;
  line?: string;
  priority?: string;
  parent?: string;
  type?: string;
  body?: string;
  bodyStdin: boolean;
  import: boolean;
  json: boolean;
};

type OrderDraftMeta = {
  slug?: string;
  line: string;
  type?: OrderType;
  priority: OrderPriority;
  parent?: string;
  status: string;
};

const parseLimit = (value: string): number => {
  const parsed = Number(value);
  if (
    !POSITIVE_INT_RE.test(value) ||
    !Number.isSafeInteger(parsed) ||
    parsed < 1
  ) {
    throw new CliError(
      `invalid --limit value "${value}": expected a positive integer`,
    );
  }
  return parsed;
};

const renderIssueBody = (meta: OrderDraftMeta, body: string): string => {
  const frontmatter = stringify(
    {
      ...(meta.slug !== undefined ? { slug: meta.slug } : {}),
      line: meta.line,
      ...(meta.type !== undefined ? { type: meta.type } : {}),
      priority: meta.priority,
      ...(meta.parent !== undefined ? { parent: meta.parent } : {}),
      status: meta.status,
    },
    { lineWidth: 0 },
  ).trimEnd();
  const trimmedBody = body.trim();
  return trimmedBody === ''
    ? `---\n${frontmatter}\n---\n`
    : `---\n${frontmatter}\n---\n\n${trimmedBody}\n`;
};

const waitTextOf = ({ slug, status }: { slug: string; status: string }) =>
  `waiting on ${slug} (${status})`;

const knownByIssueOf = (
  orders: readonly OrderSummary[],
): Map<number, string> => {
  const map = new Map<number, string>();
  for (const order of orders) {
    if (order.issueNumber !== null && order.issueNumber !== undefined) {
      map.set(order.issueNumber, order.slug);
    }
  }
  return map;
};

const hasIssueOrderChanges = (
  existing: OrderSummary,
  incoming: ParsedIssueOrder,
): boolean =>
  existing.title !== incoming.title ||
  existing.body !== incoming.body ||
  existing.line !== incoming.line ||
  existing.type !== incoming.type ||
  existing.priority !== incoming.priority ||
  existing.parentSlug !== incoming.parentSlug ||
  existing.planId !== incoming.planId ||
  existing.issueNumber !== incoming.issueNumber ||
  existing.issueUrl !== incoming.issueUrl;

const submit = async (
  api: LoopbackApiPort,
  orders: readonly ParsedOrder[],
  options?: { activeIssueNumbers?: readonly number[] },
) =>
  importOrdersContract.out[200].parse(
    await api.request('POST', '/orders/import', {
      orders: orders
        .filter((order) => order.status === 'queued')
        .map((order) => ({
          slug: order.slug,
          title: order.title,
          body: order.body,
          line: order.line,
          type: order.type,
          priority: order.priority,
          parentSlug: order.parentSlug,
          planId: order.planId,
          issueNumber: order.issueNumber ?? null,
          issueUrl: order.issueUrl ?? null,
        })),
      ...(options?.activeIssueNumbers === undefined
        ? {}
        : { activeIssueNumbers: options.activeIssueNumbers }),
    }),
  );

export const parseIssueNumberArg = (raw: string): number | null => {
  const match = ISSUE_NUMBER_RE.exec(raw.trim());
  if (!match) return null;
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
};

export const selectQueueOrders = (
  orders: readonly OrderSummary[],
  limit: number | null,
): OrderSummary[] => {
  const sorted = orders
    .map((order, index) => ({
      order,
      index,
      createdMs: Date.parse(order.createdAt),
    }))
    .sort((a, b) => {
      if (!Number.isNaN(a.createdMs) && !Number.isNaN(b.createdMs)) {
        if (b.createdMs !== a.createdMs) return b.createdMs - a.createdMs;
      } else if (a.order.createdAt !== b.order.createdAt) {
        return a.order.createdAt < b.order.createdAt ? 1 : -1;
      }
      return b.index - a.index;
    })
    .map(({ order }) => order);
  return limit === null ? sorted : sorted.slice(0, limit);
};

export const runImport = async (
  deps: CliDeps,
  args: readonly string[],
  options: { json?: boolean } = {},
): Promise<number> => {
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const forge = deps.forgeOf(manifest);
  const issueNumbers = args.map((arg) => {
    const parsed = parseIssueNumberArg(arg);
    if (parsed === null) {
      throw new CliError(
        `invalid issue number "${arg}": expected #<number> or <number>`,
      );
    }
    return parsed;
  });
  const isFullSync = issueNumbers.length === 0;
  const rawIssues = isFullSync
    ? await forge.listIssues(root, {
        label: manifest.orders.label,
        state: 'open',
      })
    : await Promise.all(
        issueNumbers.map((issueNumber) => forge.getIssue(root, issueNumber)),
      );
  const { api } = await ensureDaemon(deps);
  const existingOrders = await allOrders(api);
  const knownSlugsByIssue = knownByIssueOf(existingOrders);
  const parsedIssues = rawIssues.map((issue) => {
    try {
      return parseOrderIssue(issue, manifest.defaults.line, knownSlugsByIssue);
    } catch (error) {
      throw new CliError(
        `invalid order issue #${issue.number}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });
  let resolved: ParsedIssueOrder[];
  try {
    resolved = resolveIssueOrderRefs(parsedIssues, knownSlugsByIssue);
  } catch (error) {
    throw new CliError(error instanceof Error ? error.message : String(error));
  }
  const activeIssueNumbers = isFullSync
    ? rawIssues.map((issue) => issue.number)
    : undefined;
  const { imported, updated, cancelled, skipped } = await submit(
    api,
    resolved,
    { activeIssueNumbers },
  );
  const notQueued = resolved.filter(
    (order) => order.status !== 'queued',
  ).length;
  if (options.json) {
    deps.out(
      JSON.stringify(
        { imported, updated, cancelled, skipped, notQueued },
        null,
        2,
      ),
    );
    return EXIT.ok;
  }
  deps.out(
    `imported ${imported}, updated ${updated}, cancelled ${cancelled}, already known ${skipped}, not queued ${notQueued}`,
  );
  return EXIT.ok;
};

export const readInboxResult = async (
  deps: CliDeps,
  knownOrders: readonly OrderSummary[],
  daemonRunning: boolean,
): Promise<InboxResult> => {
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const lines = listLineNames(root);
  const forge = deps.forgeOf(manifest);
  const rawIssues = await forge.listIssues(root, {
    label: manifest.orders.label,
    state: 'open',
  });
  const bySlug = new Map(knownOrders.map((order) => [order.slug, order]));
  const knownSlugsByIssue = knownByIssueOf(knownOrders);
  const parsedByNumber = new Map<number, ParsedIssueOrder>();
  const errorsByNumber = new Map<number, string>();

  for (const issue of rawIssues) {
    try {
      const parsed = parseOrderIssue(
        issue,
        manifest.defaults.line,
        knownSlugsByIssue,
      );
      parsedByNumber.set(issue.number, parsed);
    } catch (error) {
      errorsByNumber.set(
        issue.number,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  const batchSlugsByIssue = new Map(knownSlugsByIssue);
  for (const [num, parsed] of parsedByNumber) {
    batchSlugsByIssue.set(num, parsed.slug);
  }

  const issues: InboxItem[] = rawIssues.map((issue) => {
    const parseError = errorsByNumber.get(issue.number);
    const parsed = parsedByNumber.get(issue.number);
    if (parseError !== undefined || parsed === undefined) {
      return {
        issueNumber: issue.number,
        issueUrl: issue.url,
        slug: `${issue.number}`,
        title: issue.title,
        line: null,
        priority: null,
        parentSlug: null,
        status: null,
        body: null,
        state: 'invalid',
        error: parseError ?? 'failed to parse order issue',
      };
    }
    let resolved = parsed;
    if (parsed.parentRef !== null) {
      const refNum = parseIssueNumberArg(parsed.parentRef);
      const target =
        refNum === null ? undefined : batchSlugsByIssue.get(refNum);
      if (target === undefined) {
        return {
          issueNumber: issue.number,
          issueUrl: issue.url,
          slug: parsed.slug,
          title: parsed.title,
          line: parsed.line,
          priority: parsed.priority,
          parentSlug: null,
          status: parsed.status,
          body: parsed.body,
          state: 'invalid',
          error: `order "${parsed.slug}" depends on missing issue "${parsed.parentRef}"`,
        };
      }
      resolved = { ...parsed, parentSlug: target, parentRef: null };
    }
    const existing = daemonRunning ? bySlug.get(resolved.slug) : undefined;
    const state: InboxState =
      existing !== undefined
        ? EDITABLE_STATUSES.has(existing.status) &&
          hasIssueOrderChanges(existing, resolved)
          ? 'updated'
          : 'known'
        : resolved.status !== 'queued'
          ? 'not_queued'
          : 'ready';
    return {
      issueNumber: issue.number,
      issueUrl: issue.url,
      slug: resolved.slug,
      title: resolved.title,
      line: resolved.line,
      priority: resolved.priority,
      parentSlug: resolved.parentSlug,
      status: resolved.status,
      body: resolved.body,
      state,
      error: null,
    };
  });

  return {
    daemonRunning,
    lines,
    label: manifest.orders.label,
    issues,
  };
};

export const runInbox = async (
  deps: CliDeps,
  { json }: { json: boolean },
): Promise<number> => {
  const daemon = await findDaemon(deps);
  const daemonRunning = daemon !== null;
  const knownOrders = daemon === null ? [] : await allOrders(daemon.api);
  const result = await readInboxResult(deps, knownOrders, daemonRunning);
  const { lines, label, issues } = result;
  if (json) {
    deps.out(JSON.stringify(result, null, 2));
    return EXIT.ok;
  }
  deps.out(
    `daemon: ${daemonRunning ? 'running' : 'stopped'}, label: ${label}, lines: ${lines.join(', ') || 'none'}`,
  );
  deps.out(
    issues.length === 0
      ? `no open issues with label ${label}`
      : table(
          ['ISSUE', 'ORDER', 'STATE', 'LINE', 'PRIORITY', 'NOTE'],
          issues.map((item) => [
            `#${item.issueNumber}`,
            item.slug,
            item.state,
            item.line ?? '',
            item.priority ?? '',
            item.error ??
              (item.parentSlug === null ? '' : `parent ${item.parentSlug}`),
          ]),
        ),
  );
  return EXIT.ok;
};

export const runCreate = async (
  deps: CliDeps,
  options: CreateOptions,
): Promise<number> => {
  const title = options.title?.trim() ?? '';
  if (title === '' || LINE_BREAK_RE.test(title)) {
    throw new CliError('--title is required and must be a single line');
  }
  if (options.body !== undefined && options.bodyStdin) {
    throw new CliError('--body cannot be combined with --body-stdin');
  }
  const slug =
    options.slug === undefined ? undefined : orderSlugOf(options.slug);
  if (options.slug !== undefined && slug === null) {
    throw new CliError(
      `invalid slug "${options.slug}": must be a lowercase kebab-case slug`,
    );
  }
  const priorityResult = orderPrioritySchema.safeParse(
    options.priority ?? 'medium',
  );
  if (!priorityResult.success) {
    throw new CliError(
      `invalid priority "${options.priority}": expected ${ORDER_PRIORITIES.join(', ')}`,
    );
  }
  const typeResult =
    options.type === undefined
      ? undefined
      : orderTypeSchema.safeParse(options.type);
  if (typeResult !== undefined && !typeResult.success) {
    throw new CliError(
      `invalid type "${options.type}": expected ${ORDER_TYPES.join(', ')}`,
    );
  }
  const rawParent = options.parent?.trim();
  const parentRef =
    rawParent === undefined
      ? undefined
      : parseIssueNumberArg(rawParent) !== null
        ? `#${parseIssueNumberArg(rawParent)}`
        : orderSlugOf(rawParent);
  if (rawParent !== undefined && parentRef === null) {
    throw new CliError(
      `invalid parent "${options.parent}": must be a slug or #<issue-number>`,
    );
  }
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const availableLines = listLineNames(root);
  const line = options.line?.trim() ?? manifest.defaults.line;
  if (!availableLines.includes(line)) {
    throw new CliError(
      `unknown line "${line}" (available: ${availableLines.join(', ') || 'none'})`,
    );
  }
  const body = options.bodyStdin
    ? await readStdinOf(deps)
    : (options.body ?? '');
  const issueBody = renderIssueBody(
    {
      slug: slug ?? undefined,
      line,
      type: typeResult?.data,
      priority: priorityResult.data,
      parent: parentRef ?? undefined,
      status: 'queued',
    },
    body,
  );
  const forge = deps.forgeOf(manifest);
  const created = await forge.createIssue({
    cwd: root,
    title,
    body: issueBody,
    labels: [
      {
        name: manifest.orders.label,
        color: ORDER_LABEL_COLOR,
        description: ORDER_LABEL_DESCRIPTION,
      },
    ],
  });
  let imported = 0;
  let updated = 0;
  let skipped = 0;
  let parsed = parseOrderIssue(
    {
      number: created.number,
      url: created.url,
      title,
      body: issueBody,
    },
    manifest.defaults.line,
  );
  if (options.import) {
    const { api } = await ensureDaemon(deps);
    const knownSlugsByIssue = knownByIssueOf(await allOrders(api));
    parsed = resolveIssueOrderRefs([parsed], knownSlugsByIssue)[0]!;
    const outcome = await submit(api, [parsed]);
    imported = outcome.imported;
    updated = outcome.updated;
    skipped = outcome.skipped;
  }
  if (options.json) {
    deps.out(
      JSON.stringify(
        {
          issueNumber: created.number,
          issueUrl: created.url,
          slug: parsed.slug,
          title: parsed.title,
          line: parsed.line,
          type: parsed.type,
          priority: parsed.priority,
          parentSlug: parsed.parentSlug,
          status: parsed.status,
          imported,
          updated,
          skipped,
        },
        null,
        2,
      ),
    );
    return EXIT.ok;
  }
  deps.out(
    options.import
      ? `created #${created.number} ${created.url} (imported ${imported}, updated ${updated}, already known ${skipped})`
      : `created #${created.number} ${created.url}`,
  );
  return EXIT.ok;
};

export const runQueue = async (
  deps: CliDeps,
  options: QueueOptions,
): Promise<number> => {
  const all = options.all ?? false;
  if (all && options.limit !== undefined) {
    throw new CliError('--all cannot be combined with --limit');
  }
  const limit = all
    ? null
    : options.limit === undefined
      ? DEFAULT_QUEUE_LIMIT
      : parseLimit(options.limit);
  const since =
    options.since ??
    (all || options.until !== undefined ? undefined : DEFAULT_QUEUE_SINCE);
  const filters =
    since === undefined && options.until === undefined
      ? undefined
      : { since, until: options.until };
  const { api, health } = await requireDaemon(deps);
  const orders = selectQueueOrders(await allOrders(api, filters), limit);
  if (options.json) {
    deps.out(
      JSON.stringify(
        { desired: health.desired, cells: health.cells, orders },
        null,
        2,
      ),
    );
    return EXIT.ok;
  }
  deps.out(
    `cells ${health.cells.length}/${health.desired}${health.crashLoop ? ' (crash loop: see .genba-local/logs)' : ''}`,
  );
  deps.out(
    orders.length === 0
      ? 'no orders'
      : table(
          ['ORDER', 'STATUS', 'PRIORITY', 'LINE', 'PR'],
          orders.map((order) => [
            order.slug,
            order.waitingOn === null
              ? order.status
              : `${order.status}, ${waitTextOf(order.waitingOn)}`,
            order.priority,
            order.line,
            order.prUrl ?? '',
          ]),
        ),
  );
  return EXIT.ok;
};

export const runOrder = async (
  deps: CliDeps,
  slug: string,
  { json }: { json: boolean },
): Promise<number> => {
  const { api } = await requireDaemon(deps);
  const detail = await orderDetailOf(api, slug);
  if (json) {
    deps.out(JSON.stringify(detail, null, 2));
    return EXIT.ok;
  }
  const { order, waitingOn, steps, jobs } = detail;
  deps.out(
    [
      `${order.slug}: ${order.status} (${order.line}, ${order.priority})`,
      ...(waitingOn === null ? [] : [waitTextOf(waitingOn)]),
      ...(order.prUrl === null ? [] : [`PR ${order.prUrl}`]),
      table(
        ['STATION', 'STATUS', 'ATTEMPTS'],
        steps.map((step) => [
          step.stationId,
          step.status,
          `${step.attemptsUsed}/${step.maxAttempts}`,
        ]),
      ),
      ...jobs
        .filter((job) => job.status === 'failed')
        .map(
          (job) => `\n${job.stationId} #${job.attempt}: ${job.summary ?? ''}`,
        ),
    ].join('\n'),
  );
  return EXIT.ok;
};

export const runCancel = async (
  deps: CliDeps,
  slug: string,
): Promise<number> => {
  const { api } = await requireDaemon(deps);
  await api.request('POST', `/orders/${encodeURIComponent(slug)}/cancel`);
  deps.out(`cancelled ${slug}`);
  return EXIT.ok;
};

export const runRun = async (
  deps: CliDeps,
  target: string,
): Promise<number> => {
  const issueNumber = parseIssueNumberArg(target);
  if (issueNumber === null) {
    throw new CliError(
      '`genba run` takes an issue number (#<n> or <n>); pass --once to run a local .md file',
    );
  }
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const issue = await deps.forgeOf(manifest).getIssue(root, issueNumber);
  const { api, health } = await ensureDaemon(deps);
  const knownSlugsByIssue = knownByIssueOf(await allOrders(api));
  let order: ParsedIssueOrder;
  try {
    order = resolveIssueOrderRefs(
      [parseOrderIssue(issue, manifest.defaults.line, knownSlugsByIssue)],
      knownSlugsByIssue,
    )[0]!;
  } catch (error) {
    throw new CliError(error instanceof Error ? error.message : String(error));
  }
  await submit(api, [order]);
  if (health.desired === 0) {
    await api.request('POST', '/cells/scale', { count: 1 });
  }
  const printed = new Set<string>();
  const stop = new AbortController();
  const off = onSignalOf(deps, 'SIGINT', () => stop.abort());
  try {
    while (!stop.signal.aborted) {
      const detail = await orderDetailOf(api, order.slug);
      for (const job of detail.jobs) {
        if (job.finishedAt !== null && !printed.has(job.id)) {
          printed.add(job.id);
          deps.out(`${job.stationId} #${job.attempt}: ${job.status}`);
        }
      }
      if (SETTLED.includes(detail.order.status)) {
        deps.out(
          `${order.slug}: ${detail.order.status}${detail.order.prUrl === null ? '' : ` ${detail.order.prUrl}`}`,
        );
        return ['delivered', 'merged'].includes(detail.order.status)
          ? EXIT.ok
          : EXIT.refused;
      }
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
    return INTERRUPTED_EXIT;
  } finally {
    off();
  }
};
