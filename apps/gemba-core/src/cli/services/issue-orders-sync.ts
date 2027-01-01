import type {
  OrderInputJson,
  OrderRunOptions,
} from '@repo/contracts/orders.contract';
import type { ForgePort, GitPort } from '@repo/cell/probes';
import type { CliFactoryClient } from '@repo/factory-client/cli-client';
import {
  hostFromLabels,
  normalizeHostSlug,
  orderLockRefOf,
  planFromLabels,
  planLockRefOf,
  shouldSkipIssueForHost,
  statusTransitionOf,
} from '@repo/line/claim-labels';
import type { RepoManifest } from '@repo/line/manifest';
import { parseOrderIssue, resolveIssueOrderRefs } from '@repo/line/order';
import type { ParsedIssueOrder, ParsedOrder } from '@repo/line/order';
import { allOrders } from './factory-queries.ts';
import type { OrderSummary } from './factory-queries.ts';
import { reconcileStaleRunningLabels } from './issue-labels.ts';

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
  skippedLocked?: number;
  warnings?: string[];
};

export type LockGitPort = Pick<
  GitPort,
  'headSha' | 'acquireRemoteLock' | 'releaseRemoteLock'
>;

export class IssueOrderSyncError extends Error {}

const releaseLocksBestEffort = async (
  git: LockGitPort,
  repoRoot: string,
  locks: readonly string[],
): Promise<void> => {
  for (const refName of locks) {
    await git.releaseRemoteLock(repoRoot, refName).catch(() => undefined);
  }
};

const ownedPlansOf = (
  existingOrders: readonly OrderSummary[],
  rawIssues: readonly ForgeIssueItem[],
  parsedByIssue: ReadonlyMap<number, ParsedIssueOrder>,
  currentHost: string,
): Set<string> => {
  const owned = new Set<string>();
  for (const order of existingOrders) {
    if (order.planId !== null) owned.add(order.planId);
  }
  const normalizedHost = normalizeHostSlug(currentHost);
  for (const issue of rawIssues) {
    const labelHost = hostFromLabels(issue.labels);
    if (labelHost === null || normalizeHostSlug(labelHost) !== normalizedHost) {
      continue;
    }
    const planId =
      parsedByIssue.get(issue.number)?.planId ?? planFromLabels(issue.labels);
    if (planId !== null) owned.add(planId);
  }
  return owned;
};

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
  repoRoot,
  git,
  host,
  forge,
  syncStatusLabels = true,
}: {
  api: CliFactoryClient;
  projectId?: string;
  defaultLine: string;
  rawIssues: readonly ForgeIssueItem[];
  isFullSync: boolean;
  repoRoot?: string;
  git?: LockGitPort;
  host?: string;
  forge?: Pick<ForgePort, 'setIssueLabels'>;
  syncStatusLabels?: boolean;
}): Promise<IssueSyncResult> => {
  const existingOrders = await allOrders(api, { projectId });
  const knownSlugsByIssue = knownByIssueOf(existingOrders);
  const candidateIssues =
    host === undefined
      ? rawIssues
      : rawIssues.filter(
          (issue) => !shouldSkipIssueForHost(issue.labels, host),
        );
  const parsedIssues = candidateIssues.map((issue) => {
    try {
      const parsed = parseOrderIssue(issue, defaultLine, knownSlugsByIssue);
      const labelPlanId = planFromLabels(issue.labels);
      return parsed.planId === null && labelPlanId !== null
        ? { ...parsed, planId: labelPlanId }
        : parsed;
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

  const parsedByIssue = new Map(
    resolved.map((order) => [order.issueNumber, order]),
  );
  const acquiredLocks: string[] = [];
  const claimedOrders: ParsedIssueOrder[] = [];
  let skippedLocked = 0;

  if (git !== undefined && host !== undefined && repoRoot !== undefined) {
    const ownedPlans = ownedPlansOf(
      existingOrders,
      rawIssues,
      parsedByIssue,
      host,
    );
    const blockedPlans = new Set<string>();
    let cachedBaseSha: string | undefined;
    const baseShaOf = async (): Promise<string> => {
      if (cachedBaseSha === undefined) {
        cachedBaseSha = await git.headSha(repoRoot);
      }
      return cachedBaseSha;
    };
    const claimable: ParsedIssueOrder[] = [];
    for (const order of resolved) {
      if (order.status !== 'queued') {
        claimable.push(order);
        continue;
      }
      if (order.planId !== null) {
        if (ownedPlans.has(order.planId)) {
          claimable.push(order);
          if (!knownSlugsByIssue.has(order.issueNumber)) {
            claimedOrders.push(order);
          }
          continue;
        }
        if (blockedPlans.has(order.planId)) {
          skippedLocked += 1;
          continue;
        }
        const lockRef = planLockRefOf(order.planId);
        const lockResult = await git.acquireRemoteLock(
          repoRoot,
          lockRef,
          await baseShaOf(),
        );
        if (lockResult === 'already_locked') {
          blockedPlans.add(order.planId);
          skippedLocked += 1;
          continue;
        }
        acquiredLocks.push(lockRef);
        ownedPlans.add(order.planId);
        claimable.push(order);
        claimedOrders.push(order);
        continue;
      }
      if (knownSlugsByIssue.has(order.issueNumber)) {
        claimable.push(order);
        continue;
      }
      const lockRef = orderLockRefOf(order.issueNumber);
      const lockResult = await git.acquireRemoteLock(
        repoRoot,
        lockRef,
        await baseShaOf(),
      );
      if (lockResult === 'already_locked') {
        skippedLocked += 1;
        continue;
      }
      acquiredLocks.push(lockRef);
      claimable.push(order);
      claimedOrders.push(order);
    }
    resolved = claimable;
  }

  const activeIssueNumbers = isFullSync
    ? rawIssues.map((issue) => issue.number)
    : undefined;
  let imported: number;
  let updated: number;
  let cancelled: number;
  let skipped: number;
  try {
    const outcome = await submitOrderBatch(api, resolved, {
      projectId,
      activeIssueNumbers,
    });
    imported = outcome.imported;
    updated = outcome.updated;
    cancelled = outcome.cancelled;
    skipped = outcome.skipped;
  } catch (error) {
    if (
      git !== undefined &&
      repoRoot !== undefined &&
      acquiredLocks.length > 0
    ) {
      await releaseLocksBestEffort(git, repoRoot, acquiredLocks);
    }
    throw error;
  }

  const warnings: string[] = [];
  if (
    syncStatusLabels &&
    forge !== undefined &&
    host !== undefined &&
    repoRoot !== undefined
  ) {
    const ordersToLabel =
      claimedOrders.length > 0
        ? claimedOrders
        : resolved.filter(
            (order) =>
              order.status === 'queued' &&
              !knownSlugsByIssue.has(order.issueNumber),
          );
    for (const order of ordersToLabel) {
      const transition = statusTransitionOf('queued', {
        host,
        planId: order.planId,
      });
      try {
        const labelWarnings = await forge.setIssueLabels({
          cwd: repoRoot,
          issueNumber: order.issueNumber,
          add: transition.add,
          remove: transition.remove,
        });
        warnings.push(...labelWarnings);
      } catch (error) {
        warnings.push(
          `issue #${order.issueNumber} label sync failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    const reconcileWarnings = await reconcileStaleRunningLabels({
      cwd: repoRoot,
      orders: existingOrders,
      rawIssues,
      host,
      forge,
      syncStatusLabels,
    });
    warnings.push(...reconcileWarnings);
  }

  const notQueued = resolved.filter(
    (order) => order.status !== 'queued',
  ).length;
  return {
    imported,
    updated,
    cancelled,
    skipped,
    notQueued,
    ...(git !== undefined ? { skippedLocked, warnings } : {}),
  };
};

export const syncIssueOrders = async ({
  repoRoot,
  projectId,
  manifest,
  forge,
  api,
  issueNumbers = [],
  git,
  host,
}: {
  repoRoot: string;
  projectId?: string;
  manifest: RepoManifest;
  forge: Pick<ForgePort, 'listIssues' | 'getIssue'> &
    Partial<Pick<ForgePort, 'setIssueLabels'>>;
  api: CliFactoryClient;
  issueNumbers?: readonly number[];
  git?: LockGitPort;
  host?: string;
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
    repoRoot,
    git,
    host,
    forge:
      forge.setIssueLabels === undefined
        ? undefined
        : { setIssueLabels: forge.setIssueLabels },
    syncStatusLabels: manifest.orders.syncStatusLabels,
  });
};
