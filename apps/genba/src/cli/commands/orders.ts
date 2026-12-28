import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join, relative } from 'node:path';
import {
  ORDER_PRIORITIES,
  ORDER_TYPES,
  orderPrioritySchema,
  orderTypeSchema,
} from '@repo/contracts/enums';
import type { OrderPriority, OrderType } from '@repo/contracts/enums';
import { importOrdersContract } from '@repo/contracts/orders.contract';
import { orderSlugOf, parseOrderMarkdown } from '@repo/line/order';
import type { ParsedOrder } from '@repo/line/order';
import { ORDERS_DIR, toPosixPath } from '@repo/line/runtime-paths';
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
import {
  listOrderFiles,
  ordersFolderOf,
  readOrders,
} from '../services/orders-reader.ts';

const POLL_MS = 500;
const INTERRUPTED_EXIT = 130;
const SETTLED = ['delivered', 'merged', 'blocked', 'closed', 'cancelled'];
const DEFAULT_QUEUE_SINCE = '7d';
const DEFAULT_QUEUE_LIMIT = 5;
const POSITIVE_INT_RE = /^\d+$/;
const LINE_BREAK_RE = /[\r\n]/;

export type QueueOptions = {
  json: boolean;
  since?: string;
  until?: string;
  limit?: string;
  all?: boolean;
};

export type InboxState = 'ready' | 'known' | 'not_queued' | 'invalid';

export type InboxFile = {
  path: string;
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
  files: InboxFile[];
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
  title: string;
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

const slugifyTitle = (title: string): string =>
  title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');

const renderOrderMarkdown = (meta: OrderDraftMeta, body: string): string => {
  const frontmatter = stringify(
    {
      title: meta.title,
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

const submit = async (api: LoopbackApiPort, orders: ParsedOrder[]) =>
  importOrdersContract.out[200].parse(
    await api.request('POST', '/orders/import', {
      orders: orders.filter((order) => order.status === 'queued'),
    }),
  );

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
  paths: readonly string[],
): Promise<number> => {
  const orders = await readOrders(
    deps,
    paths.length === 0 ? [await ordersFolderOf(deps)] : paths,
  );
  const { api } = await ensureDaemon(deps);
  const { imported, skipped } = await submit(api, orders);
  const notQueued = orders.filter((order) => order.status !== 'queued').length;
  deps.out(
    `imported ${imported}, already known ${skipped}, not queued ${notQueued}`,
  );
  return EXIT.ok;
};

export const readInboxResult = async (
  deps: CliDeps,
  knownSlugs: ReadonlySet<string>,
  daemonRunning: boolean,
): Promise<InboxResult> => {
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const lines = listLineNames(root);
  const files: InboxFile[] = listOrderFiles(join(root, ORDERS_DIR)).map(
    (filePath) => {
      const path = toPosixPath(relative(root, filePath));
      const slug = basename(filePath, extname(filePath));
      try {
        const parsed = parseOrderMarkdown(
          slug,
          readFileSync(filePath, 'utf8'),
          manifest.defaults.line,
        );
        const state: InboxState =
          daemonRunning && knownSlugs.has(parsed.slug)
            ? 'known'
            : parsed.status !== 'queued'
              ? 'not_queued'
              : 'ready';
        return {
          path,
          slug: parsed.slug,
          title: parsed.title,
          line: parsed.line,
          priority: parsed.priority,
          parentSlug: parsed.parentSlug,
          status: parsed.status,
          body: parsed.body,
          state,
          error: null,
        };
      } catch (error) {
        return {
          path,
          slug,
          title: null,
          line: null,
          priority: null,
          parentSlug: null,
          status: null,
          body: null,
          state: 'invalid',
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },
  );
  return { daemonRunning, lines, files };
};

export const runInbox = async (
  deps: CliDeps,
  { json }: { json: boolean },
): Promise<number> => {
  const daemon = await findDaemon(deps);
  const daemonRunning = daemon !== null;
  const knownSlugs =
    daemon === null
      ? new Set<string>()
      : new Set((await allOrders(daemon.api)).map((order) => order.slug));
  const result = await readInboxResult(deps, knownSlugs, daemonRunning);
  const { lines, files } = result;
  if (json) {
    deps.out(JSON.stringify(result, null, 2));
    return EXIT.ok;
  }
  deps.out(
    `daemon: ${daemonRunning ? 'running' : 'stopped'}, lines: ${lines.join(', ') || 'none'}`,
  );
  deps.out(
    files.length === 0
      ? 'no order files in orders/'
      : table(
          ['ORDER', 'STATE', 'LINE', 'PRIORITY', 'STATUS', 'NOTE'],
          files.map((file) => [
            file.slug,
            file.state,
            file.line ?? '',
            file.priority ?? '',
            file.status ?? '',
            file.error ??
              (file.parentSlug === null ? '' : `parent ${file.parentSlug}`),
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
  const rawSlug = options.slug ?? slugifyTitle(title);
  const slug = orderSlugOf(rawSlug);
  if (slug === null) {
    throw new CliError(
      `invalid slug "${rawSlug}": must be a lowercase kebab-case slug`,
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
  const parentSlug =
    options.parent === undefined ? undefined : orderSlugOf(options.parent);
  if (options.parent !== undefined && parentSlug === null) {
    throw new CliError(
      `invalid parent slug "${options.parent}": must be a lowercase kebab-case slug`,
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
  const folder = join(root, ORDERS_DIR);
  const filePath = join(folder, `${slug}.md`);
  const relPath = toPosixPath(relative(root, filePath));
  if (existsSync(filePath)) {
    throw new CliError(`order file already exists: ${relPath}`);
  }
  const body = options.bodyStdin
    ? await readStdinOf(deps)
    : (options.body ?? '');
  const content = renderOrderMarkdown(
    {
      title,
      line,
      type: typeResult?.data,
      priority: priorityResult.data,
      parent: parentSlug ?? undefined,
      status: 'queued',
    },
    body,
  );
  const parsed = parseOrderMarkdown(slug, content, manifest.defaults.line);
  mkdirSync(folder, { recursive: true });
  writeFileSync(filePath, content, 'utf8');
  let imported = 0;
  let skipped = 0;
  if (options.import) {
    const { api } = await ensureDaemon(deps);
    const outcome = await submit(api, [parsed]);
    imported = outcome.imported;
    skipped = outcome.skipped;
  }
  if (options.json) {
    deps.out(
      JSON.stringify(
        {
          path: relPath,
          slug: parsed.slug,
          title: parsed.title,
          line: parsed.line,
          type: parsed.type,
          priority: parsed.priority,
          parentSlug: parsed.parentSlug,
          status: parsed.status,
          imported,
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
      ? `created ${relPath} (imported ${imported}, already known ${skipped})`
      : `created ${relPath}`,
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

export const runRun = async (deps: CliDeps, path: string): Promise<number> => {
  const orders = await readOrders(deps, [path]);
  const [order] = orders;
  if (orders.length !== 1 || order === undefined) {
    throw new CliError('`genba run` takes one order file');
  }
  const { api, health } = await ensureDaemon(deps);
  await submit(api, orders);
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
