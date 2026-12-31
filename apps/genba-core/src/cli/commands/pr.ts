import { existsSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { summarizeChecks } from '@repo/cell/domain/ci';
import type { CiState } from '@repo/cell/domain/ci';
import type { PrDetails, PrMergeMethod } from '@repo/cell/ports/forge.port';
import type { ForgePort } from '@repo/cell/probes';
import type { CliFactoryClient } from '@repo/factory-client/cli-client';
import type { OrderStatus } from '@repo/contracts/enums';
import { isAssetName, toPosixPath } from '@repo/line/runtime-paths';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError, manifestOf, repoRootOf } from '../context.ts';
import { requireDaemon, resolveProjectOf } from '../daemon-link.ts';
import { orderDetailOf } from '../services/factory-queries.ts';
import type { OrderDetail } from '../services/factory-queries.ts';

const EVIDENCES_DIR = '.evidences';
const MERGE_METHODS: readonly PrMergeMethod[] = ['merge', 'squash', 'rebase'];
const DEFAULT_MERGE_METHOD: PrMergeMethod = 'squash';

export type PrViewOptions = { json: boolean; project?: string };

export type PrMergeCommandOptions = {
  method?: string;
  deleteBranch: boolean;
  json: boolean;
  project?: string;
};

export type PrChecksSummary = {
  state: CiState | 'unknown';
  failed: string[];
  error: string | null;
};

export type PrViewResult = {
  slug: string;
  pr: PrDetails;
  checks: PrChecksSummary;
  evidenceFiles: string[];
};

export type PrMergeResult = {
  slug: string;
  prNumber: number;
  method: PrMergeMethod;
  deleteBranch: boolean;
  updated: { slug: string; status: OrderStatus }[];
  skipped: string[];
};

const isMergeMethod = (value: string): value is PrMergeMethod =>
  (MERGE_METHODS as readonly string[]).includes(value);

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

const prNumberOf = (order: OrderDetail['order']): number | null => {
  if (order.artifactJson?.kind === 'pr' && order.artifactJson.number !== null) {
    return order.artifactJson.number;
  }
  return order.prNumber;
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

const formatPrView = ({
  slug,
  pr,
  checks,
  evidenceFiles,
}: PrViewResult): string => {
  const state = pr.isDraft ? `${pr.state} (draft)` : pr.state;
  const lines = [
    `${slug}: PR #${pr.number} ${pr.title}`,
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

export const runPrView = async (
  deps: CliDeps,
  slug: string,
  options: PrViewOptions,
): Promise<number> => {
  const { api } = await requireDaemon(deps);
  const root = await requireGitForgeProject(deps, api, options.project);
  const forge = deps.forgeOf(await manifestOf(deps, root));
  const { prNumber } = await orderWithPrOf(api, slug);
  const [pr, checks] = await Promise.all([
    forge.getPrDetails(root, prNumber),
    checksSummaryOf(forge, root, prNumber),
  ]);
  const evidenceFiles = listEvidenceFiles(root, slug);
  const result: PrViewResult = { slug, pr, checks, evidenceFiles };
  deps.out(
    options.json ? JSON.stringify(result, null, 2) : formatPrView(result),
  );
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
