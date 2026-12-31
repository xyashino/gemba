import { unlinkSync } from 'node:fs';
import {
  ORDER_PRIORITIES,
  ORDER_TYPES,
  orderPrioritySchema,
  orderTypeSchema,
} from '@repo/contracts/enums';
import type { OrderPriority, OrderType } from '@repo/contracts/enums';
import { orderInputJsonSchema } from '@repo/contracts/orders.contract';
import type {
  OrderInputJson,
  OrderRunOptions,
} from '@repo/contracts/orders.contract';
import {
  hostFromLabels,
  orderLockRefOf,
  planFromLabels,
  resolveHostSlug,
  statusLabelFromLabels,
  unlockRemovalsOf,
} from '@repo/line/claim-labels';
import {
  orderSlugOf,
  parseOrderIssue,
  resolveIssueOrderRefs,
} from '@repo/line/order';
import type { ParsedIssueOrder, ParsedOrder } from '@repo/line/order';
import { stringify } from 'yaml';
import { EXIT } from '#domain/exit-codes.ts';
import { BUILTIN_LINES } from '../../builtin/registry.ts';
import type { CliDeps } from '../context.ts';
import {
  CliError,
  manifestOf,
  onSignalOf,
  readStdinOf,
  repoRootOf,
} from '../context.ts';
import {
  ensureDaemon,
  findDaemon,
  requireDaemon,
  resolveProjectOf,
} from '../daemon-link.ts';
import { listLineNames } from '../fs.ts';
import { table } from '../output.ts';
import { allOrders, orderDetailOf } from '../services/factory-queries.ts';
import type { OrderSummary } from '../services/factory-queries.ts';
import {
  IssueOrderSyncError,
  fetchIssueOrders,
  knownByIssueOf,
  submitOrderBatch,
  syncFetchedIssueOrders,
} from '../services/issue-orders-sync.ts';
import {
  OrdersPublishError,
  existingIssuesBySlugOf,
  planOrdersPublish,
  validateOrdersForPublish,
} from '../services/orders-publish.ts';
import { ordersFolderOf, readOrderEntries } from '../services/orders-reader.ts';

const POLL_MS = 500;
const INTERRUPTED_EXIT = 130;
const SETTLED = ['delivered', 'merged', 'blocked', 'closed', 'cancelled'];
const DEFAULT_QUEUE_SINCE = '7d';
const DEFAULT_QUEUE_LIMIT = 5;
const POSITIVE_INT_RE = /^\d+$/;
const ISSUE_NUMBER_RE = /^#?(\d+)$/;
const LINE_BREAK_RE = /[\r\n]/;
const ORDER_LABEL_COLOR = '0075CA';
const ORDER_LABEL_DESCRIPTION = 'Gemba work order';
const EDITABLE_STATUSES = new Set(['queued', 'blocked']);

export type QueueOptions = {
  json: boolean;
  project?: string;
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
  planId: string | null;
  host: string | null;
  statusLabel: string | null;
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
  input?: string;
  import: boolean;
  json: boolean;
};

export type PublishOptions = {
  dryRun: boolean;
  delete: boolean;
  import: boolean;
  json: boolean;
};

export type PublishCreatedItem = {
  slug: string;
  title: string;
  issueNumber: number;
  issueUrl: string;
  parentIssueNumber: number | null;
  file: string;
};

export type PublishSkippedItem = {
  slug: string;
  issueNumber: number;
  reason: string;
  file: string;
};

export type PublishResult = {
  created: PublishCreatedItem[];
  skipped: PublishSkippedItem[];
  deleted: string[];
  imported: number;
};

export type RunCommandOptions = {
  noDeliver?: boolean;
};

type OrderDraftMeta = {
  slug?: string;
  line: string;
  type?: OrderType;
  priority: OrderPriority;
  parent?: string;
  dependsOn?: string;
  plan?: string;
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
      ...(meta.dependsOn !== undefined ? { depends_on: meta.dependsOn } : {}),
      ...(meta.parent !== undefined ? { parent: meta.parent } : {}),
      ...(meta.plan !== undefined ? { plan: meta.plan } : {}),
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

const parseInputJson = (raw: string | undefined): OrderInputJson | null => {
  if (raw === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new CliError(
      `invalid --input JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const checked = orderInputJsonSchema.safeParse(parsed);
  if (!checked.success) {
    throw new CliError('invalid --input value: must be a JSON object');
  }
  return checked.data;
};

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
  const { rawIssues, isFullSync } = await fetchIssueOrders(
    root,
    manifest,
    forge,
    issueNumbers,
  );
  const { api } = await ensureDaemon(deps);
  const project = await resolveProjectOf(deps, api);
  let outcome: Awaited<ReturnType<typeof syncFetchedIssueOrders>>;
  try {
    outcome = await syncFetchedIssueOrders({
      api,
      projectId: project.id,
      defaultLine: manifest.defaults.line,
      rawIssues,
      isFullSync,
      repoRoot: root,
      git: deps.git,
      host: resolveHostSlug(),
      forge,
      syncStatusLabels: manifest.orders.syncStatusLabels,
    });
  } catch (error) {
    if (error instanceof IssueOrderSyncError) {
      throw new CliError(error.message);
    }
    throw error;
  }
  const {
    imported,
    updated,
    cancelled,
    skipped,
    notQueued,
    skippedLocked = 0,
    warnings = [],
  } = outcome;
  if (options.json) {
    deps.out(
      JSON.stringify(
        {
          imported,
          updated,
          cancelled,
          skipped,
          notQueued,
          skippedLocked,
          warnings,
        },
        null,
        2,
      ),
    );
    return EXIT.ok;
  }
  deps.out(
    `imported ${imported}, updated ${updated}, cancelled ${cancelled}, already known ${skipped}, not queued ${notQueued}${skippedLocked > 0 ? `, locked by another host ${skippedLocked}` : ''}`,
  );
  for (const warning of warnings) {
    deps.err(`warning: ${warning}`);
  }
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
    const labelHost = hostFromLabels(issue.labels ?? []);
    const labelPlanId = planFromLabels(issue.labels ?? []);
    const statusLabel = statusLabelFromLabels(issue.labels ?? []);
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
        planId: labelPlanId,
        host: labelHost,
        statusLabel,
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
          planId: parsed.planId ?? labelPlanId,
          host: labelHost,
          statusLabel,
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
      planId: resolved.planId ?? labelPlanId,
      host: labelHost,
      statusLabel,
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
  const inputJson = parseInputJson(options.input);
  if (inputJson !== null && !options.import) {
    throw new CliError('--input requires --import to persist inputJson');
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
    const project = await resolveProjectOf(deps, api);
    const knownSlugsByIssue = knownByIssueOf(
      await allOrders(api, { projectId: project.id }),
    );
    parsed = resolveIssueOrderRefs([parsed], knownSlugsByIssue)[0]!;
    const outcome = await submitOrderBatch(api, [parsed], {
      projectId: project.id,
      ...(inputJson !== null ? { inputJson } : {}),
    });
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
          ...(inputJson !== null ? { inputJson } : {}),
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

export const runPublish = async (
  deps: CliDeps,
  paths: readonly string[],
  options: PublishOptions,
): Promise<number> => {
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const targetPaths = paths.length === 0 ? [await ordersFolderOf(deps)] : paths;
  const entries = await readOrderEntries(deps, targetPaths);
  const validLines = [
    ...new Set([...listLineNames(root), ...Object.keys(BUILTIN_LINES)]),
  ];
  try {
    validateOrdersForPublish(entries, validLines);
  } catch (error) {
    if (error instanceof OrdersPublishError) {
      throw new CliError(error.message);
    }
    throw error;
  }
  const forge = deps.forgeOf(manifest);
  const openIssues = await forge.listIssues(root, {
    label: manifest.orders.label,
    state: 'open',
  });
  const existingBySlug = existingIssuesBySlugOf(
    openIssues,
    manifest.defaults.line,
  );
  let plan: ReturnType<typeof planOrdersPublish>;
  try {
    plan = planOrdersPublish({ entries, validLines, existingBySlug });
  } catch (error) {
    if (error instanceof OrdersPublishError) {
      throw new CliError(error.message);
    }
    throw error;
  }

  if (options.dryRun) {
    const skipped: PublishSkippedItem[] = plan.steps
      .filter((step) => step.action === 'skip')
      .map((step) => ({
        slug: step.slug,
        issueNumber: step.issueNumber,
        reason: step.reason,
        file: step.file,
      }));
    if (options.json) {
      deps.out(
        JSON.stringify(
          {
            dryRun: true,
            plan: plan.steps.map((step) =>
              step.action === 'skip'
                ? {
                    action: 'skip',
                    slug: step.slug,
                    issueNumber: step.issueNumber,
                    reason: step.reason,
                    file: step.file,
                  }
                : {
                    action: 'create',
                    slug: step.slug,
                    title: step.title,
                    parentSlug: step.parentSlug,
                    parentIssueNumber: step.parentIssueNumber,
                    file: step.file,
                  },
            ),
            created: [],
            skipped,
            deleted: [],
            imported: 0,
          },
          null,
          2,
        ),
      );
      return EXIT.ok;
    }
    for (const step of plan.steps) {
      if (step.action === 'skip') {
        deps.out(
          `dry-run: skip ${step.slug} (#${step.issueNumber}, ${step.reason})`,
        );
      } else {
        const parentNote =
          step.parentIssueNumber !== null
            ? ` parent #${step.parentIssueNumber}`
            : step.parentSlug !== null
              ? ` parent ${step.parentSlug}`
              : '';
        deps.out(`dry-run: create ${step.slug}${parentNote}`);
      }
    }
    return EXIT.ok;
  }

  const issueBySlug = new Map(existingBySlug);
  const created: PublishCreatedItem[] = [];
  const skipped: PublishSkippedItem[] = [];
  const deleted: string[] = [];

  for (const step of plan.steps) {
    if (step.action === 'skip') {
      skipped.push({
        slug: step.slug,
        issueNumber: step.issueNumber,
        reason: step.reason,
        file: step.file,
      });
      continue;
    }
    const parentIssueNumber =
      step.parentSlug === null
        ? null
        : (issueBySlug.get(step.parentSlug) ?? null);
    const issueBody = renderIssueBody(
      {
        slug: step.order.slug,
        line: step.order.line,
        type: step.order.type ?? undefined,
        priority: step.order.priority,
        dependsOn:
          parentIssueNumber === null ? undefined : `#${parentIssueNumber}`,
        plan: step.order.planId ?? undefined,
        status: step.order.status,
      },
      step.order.body,
    );
    const issue = await forge.createIssue({
      cwd: root,
      title: step.order.title,
      body: issueBody,
      labels: [
        {
          name: manifest.orders.label,
          color: ORDER_LABEL_COLOR,
          description: ORDER_LABEL_DESCRIPTION,
        },
      ],
    });
    issueBySlug.set(step.slug, issue.number);
    created.push({
      slug: step.slug,
      title: step.title,
      issueNumber: issue.number,
      issueUrl: issue.url,
      parentIssueNumber,
      file: step.file,
    });
    if (options.delete) {
      unlinkSync(step.file);
      deleted.push(step.file);
    }
  }

  let imported = 0;
  if (options.import && created.length > 0) {
    const issueNumbers = [
      ...new Set([
        ...created.map((item) => item.issueNumber),
        ...created.flatMap((item) =>
          item.parentIssueNumber === null ? [] : [item.parentIssueNumber],
        ),
      ]),
    ];
    const { rawIssues, isFullSync } = await fetchIssueOrders(
      root,
      manifest,
      forge,
      issueNumbers,
    );
    const { api } = await ensureDaemon(deps);
    const project = await resolveProjectOf(deps, api);
    try {
      const outcome = await syncFetchedIssueOrders({
        api,
        projectId: project.id,
        defaultLine: manifest.defaults.line,
        rawIssues,
        isFullSync,
      });
      imported = outcome.imported;
    } catch (error) {
      if (error instanceof IssueOrderSyncError) {
        throw new CliError(error.message);
      }
      throw error;
    }
  }

  const result: PublishResult = { created, skipped, deleted, imported };
  if (options.json) {
    deps.out(JSON.stringify(result, null, 2));
    return EXIT.ok;
  }
  for (const item of created) {
    const parentNote =
      item.parentIssueNumber === null
        ? ''
        : ` (depends_on #${item.parentIssueNumber})`;
    deps.out(`created #${item.issueNumber} ${item.slug}${parentNote}`);
  }
  for (const item of skipped) {
    deps.out(`skipped ${item.slug} (#${item.issueNumber}, ${item.reason})`);
  }
  if (deleted.length > 0) {
    deps.out(`deleted ${deleted.length} file(s)`);
  }
  if (options.import) {
    deps.out(`imported ${imported}`);
  }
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
  const { api, health } = await requireDaemon(deps);
  const projectId = all
    ? undefined
    : (await resolveProjectOf(deps, api, options.project)).id;
  const queryFilters =
    projectId === undefined &&
    since === undefined &&
    options.until === undefined
      ? undefined
      : { projectId, since, until: options.until };
  const orders = selectQueueOrders(await allOrders(api, queryFilters), limit);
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
  const detail = await orderDetailOf(api, slug).catch(() => null);
  await api.orders.cancel(slug);
  const issueNumber = detail?.order.issueNumber ?? null;
  const planId = detail?.order.planId ?? null;
  if (issueNumber !== null && planId === null) {
    const root = await repoRootOf(deps).catch(() => null);
    if (root !== null) {
      await deps.git
        .releaseRemoteLock(root, orderLockRefOf(issueNumber))
        .catch((error: unknown) => {
          deps.err(
            `warning: failed to release lock for #${issueNumber}: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      const manifest = await manifestOf(deps, root).catch(() => null);
      if (manifest !== null) {
        const forge = deps.forgeOf(manifest);
        const issue = await forge.getIssue(root, issueNumber).catch(() => null);
        if (issue !== null) {
          const remove = unlockRemovalsOf(issue.labels).filter((label) =>
            issue.labels.includes(label),
          );
          if (remove.length > 0) {
            await forge
              .setIssueLabels({ cwd: root, issueNumber, remove })
              .catch((error: unknown) => {
                deps.err(
                  `warning: failed to remove labels from #${issueNumber}: ${error instanceof Error ? error.message : String(error)}`,
                );
              });
          }
        }
      }
    }
  }
  deps.out(`cancelled ${slug}`);
  return EXIT.ok;
};

export const runOrderClose = async (
  deps: CliDeps,
  target: string,
  options: { json: boolean },
): Promise<number> => {
  const issueNumber = parseIssueNumberArg(target);
  if (issueNumber === null) {
    throw new CliError(
      `invalid issue number "${target}": expected #<number> or <number>`,
    );
  }
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const forge = deps.forgeOf(manifest);
  const issue = await forge.getIssue(root, issueNumber);
  const alreadyClosed = issue.state === 'closed';
  if (!alreadyClosed) {
    await forge.closeIssue(root, issueNumber);
  }
  const result = {
    issueNumber,
    closed: true,
    url: issue.url,
    ...(alreadyClosed ? { alreadyClosed: true } : {}),
  };
  if (options.json) {
    deps.out(JSON.stringify(result, null, 2));
    return EXIT.ok;
  }
  deps.out(
    alreadyClosed
      ? `already closed #${issueNumber}`
      : `closed #${issueNumber}${issue.url ? ` ${issue.url}` : ''}`,
  );
  return EXIT.ok;
};

export const runOrderUnlock = async (
  deps: CliDeps,
  target: string,
  options: { project?: string; json: boolean },
): Promise<number> => {
  const issueNumber = parseIssueNumberArg(target);
  if (issueNumber === null) {
    throw new CliError(
      `invalid issue number "${target}": expected #<number> or <number>`,
    );
  }
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const lockRef = orderLockRefOf(issueNumber);
  await deps.git.releaseRemoteLock(root, lockRef);
  const forge = deps.forgeOf(manifest);
  const warnings: string[] = [];
  let removedLabels: string[] = [];
  try {
    const issue = await forge.getIssue(root, issueNumber);
    if (statusLabelFromLabels(issue.labels) !== 'delivered') {
      const remove = unlockRemovalsOf(issue.labels).filter((label) =>
        issue.labels.includes(label),
      );
      if (remove.length > 0) {
        const labelWarnings = await forge.setIssueLabels({
          cwd: root,
          issueNumber,
          remove,
        });
        warnings.push(...labelWarnings);
        removedLabels = remove;
      }
    }
  } catch (error) {
    warnings.push(
      `issue #${issueNumber} label cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const result = {
    issueNumber,
    lockRef,
    unlocked: true,
    removedLabels,
    warnings,
  };
  if (options.json) {
    deps.out(JSON.stringify(result, null, 2));
    return EXIT.ok;
  }
  deps.out(
    `unlocked #${issueNumber} (${lockRef})${removedLabels.length > 0 ? `, removed ${removedLabels.join(', ')}` : ''}`,
  );
  for (const warning of warnings) {
    deps.err(`warning: ${warning}`);
  }
  return EXIT.ok;
};

export const submitAndFollowOrder = async (
  deps: CliDeps,
  order: ParsedOrder,
  runOptions?: OrderRunOptions,
  projectId?: string,
): Promise<number> => {
  const { api, health } = await ensureDaemon(deps);
  const resolvedProjectId = projectId ?? (await resolveProjectOf(deps, api)).id;
  await submitOrderBatch(api, [order], {
    projectId: resolvedProjectId,
    runOptions,
  });
  if (health.desired === 0) {
    await api.cells.scale({ count: 1 });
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

export const runRun = async (
  deps: CliDeps,
  target: string,
  options: RunCommandOptions = {},
): Promise<number> => {
  const issueNumber = parseIssueNumberArg(target);
  if (issueNumber === null) {
    throw new CliError('`gc order run` takes an issue number (#<n> or <n>)');
  }
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const issue = await deps.forgeOf(manifest).getIssue(root, issueNumber);
  const { api } = await ensureDaemon(deps);
  const project = await resolveProjectOf(deps, api);
  const knownSlugsByIssue = knownByIssueOf(
    await allOrders(api, { projectId: project.id }),
  );
  let order: ParsedIssueOrder;
  try {
    order = resolveIssueOrderRefs(
      [parseOrderIssue(issue, manifest.defaults.line, knownSlugsByIssue)],
      knownSlugsByIssue,
    )[0]!;
  } catch (error) {
    throw new CliError(error instanceof Error ? error.message : String(error));
  }
  return submitAndFollowOrder(
    deps,
    order,
    options.noDeliver ? { deliver: false } : undefined,
    project.id,
  );
};
