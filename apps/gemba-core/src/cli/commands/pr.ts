import { existsSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { summarizeChecks } from '@repo/cell/domain/ci';
import type { CiState } from '@repo/cell/domain/ci';
import type {
  ForgePrSummary,
  PrCloseOptions,
  PrDetails,
  PrMergeMethod,
} from '@repo/cell/ports/forge.port';
import type { ForgePort } from '@repo/cell/probes';
import type { CliFactoryClient } from '@repo/factory-client/cli-client';
import type { OrderStatus, PrOutcome } from '@repo/contracts/enums';
import { isAssetName, toPosixPath } from '@repo/line/runtime-paths';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError, manifestOf, repoRootOf } from '../context.ts';
import { findDaemon, requireDaemon, resolveProjectOf } from '../daemon-link.ts';
import { table } from '../output.ts';
import { allOrders, orderDetailOf } from '../services/factory-queries.ts';
import type { OrderDetail, OrderSummary } from '../services/factory-queries.ts';
import { clearClosedPrIssue } from '../services/issue-labels.ts';

const EVIDENCES_DIR = '.evidences';
const MERGE_METHODS: readonly PrMergeMethod[] = ['merge', 'squash', 'rebase'];
const DEFAULT_MERGE_METHOD: PrMergeMethod = 'squash';
const PR_STATES: readonly (PrOutcome | 'all')[] = [
  'open',
  'closed',
  'merged',
  'all',
];
const DEFAULT_PR_STATE: PrOutcome | 'all' = 'open';
const NUMERIC_PR_PATTERN = /^#?(\d+)$/;

export type PrListCommandOptions = {
  base?: string;
  state?: string;
  json: boolean;
  project?: string;
};

export type PrViewOptions = { json: boolean; project?: string };

export type PrCloseCommandOptions = {
  reason?: string;
  json: boolean;
  project?: string;
};

export type PrDraftCommandOptions = {
  ready: boolean;
  json: boolean;
  project?: string;
};

export type PrMergeCommandOptions = {
  method?: string;
  deleteBranch: boolean;
  json: boolean;
  project?: string;
};

export type PrListItem = ForgePrSummary & {
  orderSlug: string | null;
  orderStatus: OrderStatus | null;
};

export type PrChecksSummary = {
  state: CiState | 'unknown';
  failed: string[];
  error: string | null;
};

export type PrViewResult = {
  slug: string | null;
  pr: PrDetails;
  checks: PrChecksSummary;
  evidenceFiles: string[];
};

export type PrCloseResult = {
  ref: string;
  prNumber: number;
  slug: string | null;
  reason: string | null;
  updated: { slug: string; status: OrderStatus }[];
  skipped: string[];
};

export type PrDraftResult = {
  ref: string;
  prNumber: number;
  slug: string | null;
  isDraft: boolean;
};

export type PrMergeResult = {
  slug: string;
  prNumber: number;
  method: PrMergeMethod;
  deleteBranch: boolean;
  updated: { slug: string; status: OrderStatus }[];
  skipped: string[];
};

type PrTarget =
  { kind: 'number'; prNumber: number } | { kind: 'slug'; slug: string };

type ResolvedPr = {
  api: CliFactoryClient | null;
  root: string;
  prNumber: number;
  slug: string | null;
  status: OrderStatus | null;
  issueNumber: number | null;
  planId: string | null;
};

const isMergeMethod = (value: string): value is PrMergeMethod =>
  (MERGE_METHODS as readonly string[]).includes(value);

const isPrState = (value: string): value is PrOutcome | 'all' =>
  (PR_STATES as readonly string[]).includes(value);

const parsePrTarget = (ref: string): PrTarget => {
  const match = NUMERIC_PR_PATTERN.exec(ref.trim());
  if (match !== null) {
    const prNumber = Number(match[1]);
    if (Number.isInteger(prNumber) && prNumber > 0) {
      return { kind: 'number', prNumber };
    }
  }
  return { kind: 'slug', slug: ref };
};

const collectFiles = (dir: string, base: string, out: string[]): void => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, base, out);
    } else if (entry.isFile()) {
      out.push(toPosixPath(relative(base, full)));
    }
  }
};

const listEvidenceFiles = (repoRoot: string, slug: string): string[] => {
  if (!isAssetName(slug)) return [];
  const dir = join(repoRoot, EVIDENCES_DIR, slug);
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  collectFiles(dir, dir, files);
  return files.sort();
};

const prNumberOf = (
  order: Pick<OrderSummary, 'artifactJson' | 'prNumber'>,
): number | null => {
  if (order.artifactJson?.kind === 'pr' && order.artifactJson.number !== null) {
    return order.artifactJson.number;
  }
  return order.prNumber;
};

const orderByPrNumberOf = (
  orders: readonly OrderSummary[],
): Map<number, OrderSummary> => {
  const byPr = new Map<number, OrderSummary>();
  for (const order of orders) {
    const prNumber = prNumberOf(order);
    if (prNumber === null) continue;
    const existing = byPr.get(prNumber);
    if (existing === undefined || order.status === 'delivered') {
      byPr.set(prNumber, order);
    }
  }
  return byPr;
};

const orderWithPrOf = async (
  api: CliFactoryClient,
  slug: string,
): Promise<{ detail: OrderDetail; prNumber: number }> => {
  const detail = await orderDetailOf(api, slug);
  const prNumber = prNumberOf(detail.order);
  if (prNumber === null) {
    throw new CliError(`order ${slug} has no PR`);
  }
  return { detail, prNumber };
};

const requireGitForgeProject = async (
  deps: CliDeps,
  api: CliFactoryClient,
  projectRef: string | undefined,
): Promise<string> => {
  if (projectRef === undefined) return repoRootOf(deps);
  const project = await resolveProjectOf(deps, api, projectRef);
  if (project.adapter !== 'git-forge') {
    throw new CliError(
      `project ${project.name} uses adapter "${project.adapter}"; PR commands require a git-forge project`,
    );
  }
  return project.rootPath;
};

const optionalDaemonContextOf = async (
  deps: CliDeps,
  projectRef: string | undefined,
): Promise<{ api: CliFactoryClient | null; root: string }> => {
  const link =
    projectRef !== undefined
      ? await requireDaemon(deps)
      : await findDaemon(deps);
  const api = link?.api ?? null;
  const root =
    api !== null
      ? await requireGitForgeProject(deps, api, projectRef)
      : await repoRootOf(deps);
  return { api, root };
};

const resolvePrTarget = async (
  deps: CliDeps,
  ref: string,
  projectRef: string | undefined,
): Promise<ResolvedPr> => {
  const target = parsePrTarget(ref);
  if (target.kind === 'slug') {
    const { api } = await requireDaemon(deps);
    const root = await requireGitForgeProject(deps, api, projectRef);
    const { detail, prNumber } = await orderWithPrOf(api, target.slug);
    return {
      api,
      root,
      prNumber,
      slug: target.slug,
      status: detail.order.status,
      issueNumber: detail.order.issueNumber,
      planId: detail.order.planId,
    };
  }
  const { api, root } = await optionalDaemonContextOf(deps, projectRef);
  if (api === null) {
    return {
      api: null,
      root,
      prNumber: target.prNumber,
      slug: null,
      status: null,
      issueNumber: null,
      planId: null,
    };
  }
  const order = orderByPrNumberOf(await allOrders(api)).get(target.prNumber);
  return {
    api,
    root,
    prNumber: target.prNumber,
    slug: order?.slug ?? null,
    status: order?.status ?? null,
    issueNumber: order?.issueNumber ?? null,
    planId: order?.planId ?? null,
  };
};

const checksSummaryOf = async (
  forge: ForgePort,
  root: string,
  prNumber: number,
): Promise<PrChecksSummary> => {
  try {
    return {
      ...summarizeChecks(await forge.getPrChecks(root, prNumber)),
      error: null,
    };
  } catch (error) {
    return {
      state: 'unknown',
      failed: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
};

const formatChecks = (checks: PrChecksSummary): string => {
  if (checks.error !== null) return `${checks.state} (${checks.error})`;
  if (checks.failed.length > 0) {
    return `${checks.state} (${checks.failed.join(', ')})`;
  }
  return checks.state;
};

const formatPrList = (items: readonly PrListItem[]): string =>
  items.length === 0
    ? 'no PRs found'
    : table(
        ['PR', 'STATE', 'MERGEABLE', 'ORDER', 'TITLE'],
        items.map((item) => [
          `#${item.number}`,
          item.isDraft ? `${item.state} (draft)` : item.state,
          item.mergeable,
          item.orderSlug === null
            ? '-'
            : `${item.orderSlug} (${item.orderStatus})`,
          item.title,
        ]),
      );

const formatPrView = ({
  slug,
  pr,
  checks,
  evidenceFiles,
}: PrViewResult): string => {
  const state = pr.isDraft ? `${pr.state} (draft)` : pr.state;
  const heading =
    slug === null
      ? `PR #${pr.number} ${pr.title}`
      : `${slug}: PR #${pr.number} ${pr.title}`;
  const lines = [
    heading,
    `url: ${pr.url}`,
    `state: ${state}`,
    `ci: ${formatChecks(checks)}`,
    `files: ${pr.files.length} changed (+${pr.additions} -${pr.deletions})`,
    ...pr.files.map(
      (file) => `  ${file.path} (+${file.additions} -${file.deletions})`,
    ),
    ...(evidenceFiles.length > 0
      ? [`evidence: ${evidenceFiles.join(', ')}`]
      : []),
  ];
  return lines.join('\n');
};

export const runPrList = async (
  deps: CliDeps,
  options: PrListCommandOptions,
): Promise<number> => {
  const state = options.state ?? DEFAULT_PR_STATE;
  if (!isPrState(state)) {
    throw new CliError(
      `invalid --state value "${state}": expected ${PR_STATES.join('|')}`,
    );
  }
  const { api, root } = await optionalDaemonContextOf(deps, options.project);
  const manifest = await manifestOf(deps, root);
  const forge = deps.forgeOf(manifest);
  const baseBranch = options.base ?? manifest.git.baseBranch;
  const [prs, orders] = await Promise.all([
    forge.listPrs(root, { baseBranch, state }),
    api !== null ? allOrders(api) : Promise.resolve([]),
  ]);
  const byPr = orderByPrNumberOf(orders);
  const items: PrListItem[] = prs.map((pr) => {
    const order = byPr.get(pr.number);
    return {
      number: pr.number,
      url: pr.url,
      title: pr.title,
      state: pr.state,
      isDraft: pr.isDraft,
      mergeable: pr.mergeable,
      headBranch: pr.headBranch,
      baseBranch: pr.baseBranch,
      updatedAt: pr.updatedAt,
      orderSlug: order?.slug ?? null,
      orderStatus: order?.status ?? null,
    };
  });
  deps.out(options.json ? JSON.stringify(items, null, 2) : formatPrList(items));
  return EXIT.ok;
};

export const runPrView = async (
  deps: CliDeps,
  ref: string,
  options: PrViewOptions,
): Promise<number> => {
  const target = parsePrTarget(ref);
  let root: string;
  let prNumber: number;
  let slug: string | null;
  if (target.kind === 'number') {
    const context = await optionalDaemonContextOf(deps, options.project);
    root = context.root;
    prNumber = target.prNumber;
    slug = null;
  } else {
    const { api } = await requireDaemon(deps);
    root = await requireGitForgeProject(deps, api, options.project);
    const resolved = await orderWithPrOf(api, target.slug);
    prNumber = resolved.prNumber;
    slug = target.slug;
  }
  const forge = deps.forgeOf(await manifestOf(deps, root));
  const [pr, checks] = await Promise.all([
    forge.getPrDetails(root, prNumber),
    checksSummaryOf(forge, root, prNumber),
  ]);
  const evidenceFiles = slug === null ? [] : listEvidenceFiles(root, slug);
  const result: PrViewResult = { slug, pr, checks, evidenceFiles };
  deps.out(
    options.json ? JSON.stringify(result, null, 2) : formatPrView(result),
  );
  return EXIT.ok;
};

export const runPrClose = async (
  deps: CliDeps,
  ref: string,
  options: PrCloseCommandOptions,
): Promise<number> => {
  const resolved = await resolvePrTarget(deps, ref, options.project);
  const manifest = await manifestOf(deps, resolved.root);
  const forge = deps.forgeOf(manifest);
  const closeOptions: PrCloseOptions | undefined =
    options.reason !== undefined ? { comment: options.reason } : undefined;
  await forge.closePr(resolved.root, resolved.prNumber, closeOptions);
  let updated: { slug: string; status: OrderStatus }[] = [];
  let skipped: string[] = [];
  if (resolved.slug !== null && resolved.api !== null) {
    if (resolved.status === 'delivered') {
      try {
        const synced = await resolved.api.orders.syncPrs({
          updates: [{ slug: resolved.slug, outcome: 'closed' }],
        });
        updated = synced.updated;
        skipped = synced.skipped;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new CliError(
          `PR #${resolved.prNumber} closed remotely, but Factory sync failed: ${message}. Run \`gc pr sync\` to reconcile.`,
        );
      }
      if (
        resolved.issueNumber !== null &&
        updated.some(
          (item) => item.slug === resolved.slug && item.status === 'closed',
        )
      ) {
        await clearClosedPrIssue({
          cwd: resolved.root,
          issueNumber: resolved.issueNumber,
          planId: resolved.planId,
          forge,
          git: deps.git,
          syncStatusLabels: manifest.orders.syncStatusLabels,
          warn: deps.err,
        });
      }
    } else {
      skipped = [resolved.slug];
    }
  }
  const result: PrCloseResult = {
    ref,
    prNumber: resolved.prNumber,
    slug: resolved.slug,
    reason: options.reason ?? null,
    updated,
    skipped,
  };
  const label =
    resolved.slug === null
      ? `PR #${resolved.prNumber}`
      : `${resolved.slug} (PR #${resolved.prNumber})`;
  deps.out(options.json ? JSON.stringify(result, null, 2) : `closed ${label}`);
  return EXIT.ok;
};

export const runPrDraft = async (
  deps: CliDeps,
  ref: string,
  options: PrDraftCommandOptions,
): Promise<number> => {
  const resolved = await resolvePrTarget(deps, ref, options.project);
  const forge = deps.forgeOf(await manifestOf(deps, resolved.root));
  const isDraft = !options.ready;
  await forge.setPrDraft(resolved.root, resolved.prNumber, isDraft);
  const result: PrDraftResult = {
    ref,
    prNumber: resolved.prNumber,
    slug: resolved.slug,
    isDraft,
  };
  const label =
    resolved.slug === null
      ? `PR #${resolved.prNumber}`
      : `${resolved.slug} (PR #${resolved.prNumber})`;
  const text = isDraft
    ? `marked ${label} as draft`
    : `marked ${label} as ready`;
  deps.out(options.json ? JSON.stringify(result, null, 2) : text);
  return EXIT.ok;
};

export const runPrMerge = async (
  deps: CliDeps,
  slug: string,
  options: PrMergeCommandOptions,
): Promise<number> => {
  const method = options.method ?? DEFAULT_MERGE_METHOD;
  if (!isMergeMethod(method)) {
    throw new CliError(
      `invalid --method value "${method}": expected ${MERGE_METHODS.join('|')}`,
    );
  }
  const { api } = await requireDaemon(deps);
  const root = await requireGitForgeProject(deps, api, options.project);
  const forge = deps.forgeOf(await manifestOf(deps, root));
  const { detail, prNumber } = await orderWithPrOf(api, slug);
  if (detail.order.status !== 'delivered') {
    throw new CliError(
      `order ${slug} cannot be merged from status ${detail.order.status}: must be delivered`,
    );
  }
  await forge.mergePr(root, prNumber, {
    method,
    deleteBranch: options.deleteBranch,
  });
  let synced;
  try {
    synced = await api.orders.syncPrs({
      updates: [{ slug, outcome: 'merged' }],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CliError(
      `PR #${prNumber} merged remotely, but Factory sync failed: ${message}. Run \`gc pr sync\` to reconcile.`,
    );
  }
  const result: PrMergeResult = {
    slug,
    prNumber,
    method,
    deleteBranch: options.deleteBranch,
    updated: synced.updated,
    skipped: synced.skipped,
  };
  deps.out(
    options.json
      ? JSON.stringify(result, null, 2)
      : `merged ${slug} (PR #${prNumber}, ${method})`,
  );
  return EXIT.ok;
};
