import type {
  OrderInputJson,
  OrderRunOptions,
} from '@repo/contracts/orders.contract';
import type { CliFactoryClient } from '@repo/factory-client/cli-client';
import { parseOrderIssue, resolveIssueOrderRefs } from '@repo/line/order';
import type { ParsedIssueOrder, ParsedOrder } from '@repo/line/order';
import type { RepoManifest } from '@repo/line/manifest';
import type { ForgePort } from '@repo/cell/probes';
import { allOrders } from './factory-queries.ts';
import type { OrderSummary } from './factory-queries.ts';

export type ForgeIssueItem = Awaited<ReturnType<ForgePort['getIssue']>>;

export type FetchedIssueOrders = {
  rawIssues: ForgeIssueItem[];
  isFullSync: boolean;
};

export type IssueSyncResult = {
  imported: number;
  updated: number;
  cancelled: number;
  skipped: number;
  notQueued: number;
};

export class IssueOrderSyncError extends Error {}

export const knownByIssueOf = (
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

export const submitOrderBatch = async (
  api: Pick<CliFactoryClient, 'orders'>,
  orders: readonly ParsedOrder[],
  options?: {
    projectId?: string;
    activeIssueNumbers?: readonly number[];
    runOptions?: OrderRunOptions | null;
    inputJson?: OrderInputJson | null;
    externalRef?: string | null;
  },
) =>
  api.orders.import({
    ...(options?.projectId !== undefined
      ? { projectId: options.projectId }
      : {}),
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
        ...(options?.inputJson !== undefined
          ? { inputJson: options.inputJson }
          : {}),
        ...(options?.externalRef !== undefined
          ? { externalRef: options.externalRef }
          : {}),
        ...(options?.runOptions !== undefined
          ? { runOptions: options.runOptions }
          : {}),
      })),
    ...(options?.activeIssueNumbers === undefined
      ? {}
      : { activeIssueNumbers: [...options.activeIssueNumbers] }),
  });

export const fetchIssueOrders = async (
  repoRoot: string,
  manifest: RepoManifest,
  forge: Pick<ForgePort, 'listIssues' | 'getIssue'>,
  issueNumbers: readonly number[] = [],
): Promise<FetchedIssueOrders> => {
  const isFullSync = issueNumbers.length === 0;
  const rawIssues = isFullSync
    ? await forge.listIssues(repoRoot, {
        label: manifest.orders.label,
        state: 'open',
      })
    : await Promise.all(
        issueNumbers.map((issueNumber) =>
          forge.getIssue(repoRoot, issueNumber),
        ),
      );
  return { rawIssues, isFullSync };
};

export const syncFetchedIssueOrders = async ({
  api,
  projectId,
  defaultLine,
  rawIssues,
  isFullSync,
}: {
  api: CliFactoryClient;
  projectId?: string;
  defaultLine: string;
  rawIssues: readonly ForgeIssueItem[];
  isFullSync: boolean;
}): Promise<IssueSyncResult> => {
  const existingOrders = await allOrders(api, { projectId });
  const knownSlugsByIssue = knownByIssueOf(existingOrders);
  const parsedIssues = rawIssues.map((issue) => {
    try {
      return parseOrderIssue(issue, defaultLine, knownSlugsByIssue);
    } catch (error) {
      throw new IssueOrderSyncError(
        `invalid order issue #${issue.number}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });
  let resolved: ParsedIssueOrder[];
  try {
    resolved = resolveIssueOrderRefs(parsedIssues, knownSlugsByIssue);
  } catch (error) {
    throw new IssueOrderSyncError(
      error instanceof Error ? error.message : String(error),
    );
  }
  const activeIssueNumbers = isFullSync
    ? rawIssues.map((issue) => issue.number)
    : undefined;
  const { imported, updated, cancelled, skipped } = await submitOrderBatch(
    api,
    resolved,
    { projectId, activeIssueNumbers },
  );
  const notQueued = resolved.filter(
    (order) => order.status !== 'queued',
  ).length;
  return { imported, updated, cancelled, skipped, notQueued };
};

export const syncIssueOrders = async ({
  repoRoot,
  projectId,
  manifest,
  forge,
  api,
  issueNumbers = [],
}: {
  repoRoot: string;
  projectId?: string;
  manifest: RepoManifest;
  forge: Pick<ForgePort, 'listIssues' | 'getIssue'>;
  api: CliFactoryClient;
  issueNumbers?: readonly number[];
}): Promise<IssueSyncResult> => {
  const { rawIssues, isFullSync } = await fetchIssueOrders(
    repoRoot,
    manifest,
    forge,
    issueNumbers,
  );
  return syncFetchedIssueOrders({
    api,
    projectId,
    defaultLine: manifest.defaults.line,
    rawIssues,
    isFullSync,
  });
};
