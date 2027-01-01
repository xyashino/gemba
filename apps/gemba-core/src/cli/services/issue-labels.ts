import type { ForgePort, GitPort } from '@repo/cell/probes';
import {
  DELIVERED_LABEL,
  HOST_LABEL_PREFIX,
  hostFromLabels,
  normalizeHostSlug,
  orderLockRefOf,
  statusLabelFromLabels,
  statusTransitionOf,
  unlockRemovalsOf,
} from '@repo/line/claim-labels';
import type {
  IssueStatusPhase,
  LabelTransition,
} from '@repo/line/claim-labels';

export type LabelForgePort = Pick<ForgePort, 'getIssue' | 'setIssueLabels'>;

export type LabelGitPort = Pick<GitPort, 'releaseRemoteLock'>;

export type ReconcileOrderInput = {
  status: string;
  issueNumber: number | null;
  planId: string | null;
};

export type ReconcileIssueInput = {
  number: number;
  state: string;
  labels: readonly string[];
};

const errorMessageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const filterMissingTransition = (
  labels: readonly string[],
  transition: LabelTransition,
): LabelTransition => ({
  add: transition.add.filter((label) => !labels.includes(label.name)),
  remove: transition.remove.filter((label) => labels.includes(label)),
});

const releaseOrderLockBestEffort = async (
  git: LabelGitPort,
  cwd: string,
  issueNumber: number,
  planId: string | null,
  warn: (message: string) => void,
): Promise<void> => {
  if (planId !== null) return;
  try {
    await git.releaseRemoteLock(cwd, orderLockRefOf(issueNumber));
  } catch (error) {
    warn(
      `warning: failed to release lock for #${issueNumber}: ${errorMessageOf(error)}`,
    );
  }
};

export const applyIssueLabelTransition = async ({
  cwd,
  issueNumber,
  phase,
  host,
  planId,
  forge,
  syncStatusLabels,
  warn,
}: {
  cwd: string;
  issueNumber: number;
  phase: IssueStatusPhase;
  host?: string | null;
  planId?: string | null;
  forge: LabelForgePort;
  syncStatusLabels: boolean;
  warn: (message: string) => void;
}): Promise<void> => {
  if (!syncStatusLabels) return;
  try {
    const issue = await forge.getIssue(cwd, issueNumber);
    const transition = filterMissingTransition(
      issue.labels,
      statusTransitionOf(phase, { host, planId }),
    );
    if (transition.add.length === 0 && transition.remove.length === 0) return;
    const warnings = await forge.setIssueLabels({
      cwd,
      issueNumber,
      add: transition.add,
      remove: transition.remove,
    });
    for (const warning of warnings) warn(`warning: ${warning}`);
  } catch (error) {
    warn(
      `warning: failed to update labels for #${issueNumber}: ${errorMessageOf(error)}`,
    );
  }
};

export const clearClosedPrIssue = async ({
  cwd,
  issueNumber,
  planId,
  forge,
  git,
  syncStatusLabels,
  warn,
}: {
  cwd: string;
  issueNumber: number;
  planId: string | null;
  forge: LabelForgePort;
  git: LabelGitPort;
  syncStatusLabels: boolean;
  warn: (message: string) => void;
}): Promise<void> => {
  if (!syncStatusLabels) {
    await releaseOrderLockBestEffort(git, cwd, issueNumber, planId, warn);
    return;
  }
  let issue: Awaited<ReturnType<ForgePort['getIssue']>>;
  try {
    issue = await forge.getIssue(cwd, issueNumber);
  } catch (error) {
    warn(
      `warning: failed to read issue #${issueNumber} for label cleanup: ${errorMessageOf(error)}`,
    );
    await releaseOrderLockBestEffort(git, cwd, issueNumber, planId, warn);
    return;
  }
  if (issue.state !== 'open') return;
  await releaseOrderLockBestEffort(git, cwd, issueNumber, planId, warn);
  const hostLabels = issue.labels.filter((label) =>
    label.startsWith(HOST_LABEL_PREFIX),
  );
  const remove = [...new Set([DELIVERED_LABEL.name, ...hostLabels])].filter(
    (label) => issue.labels.includes(label),
  );
  if (remove.length === 0) return;
  try {
    const warnings = await forge.setIssueLabels({ cwd, issueNumber, remove });
    for (const warning of warnings) warn(`warning: ${warning}`);
  } catch (error) {
    warn(
      `warning: failed to remove labels from #${issueNumber}: ${errorMessageOf(error)}`,
    );
  }
};

export const clearCancelledOrderIssue = async ({
  cwd,
  issueNumber,
  planId,
  forge,
  git,
  syncStatusLabels,
  warn,
}: {
  cwd: string;
  issueNumber: number;
  planId: string | null;
  forge: LabelForgePort;
  git: LabelGitPort;
  syncStatusLabels: boolean;
  warn: (message: string) => void;
}): Promise<void> => {
  await releaseOrderLockBestEffort(git, cwd, issueNumber, planId, warn);
  if (!syncStatusLabels) return;
  try {
    const issue = await forge.getIssue(cwd, issueNumber);
    const remove = unlockRemovalsOf(issue.labels).filter((label) =>
      issue.labels.includes(label),
    );
    if (remove.length === 0) return;
    const warnings = await forge.setIssueLabels({ cwd, issueNumber, remove });
    for (const warning of warnings) warn(`warning: ${warning}`);
  } catch (error) {
    warn(
      `warning: failed to remove labels from #${issueNumber}: ${errorMessageOf(error)}`,
    );
  }
};

export const reconcileStaleRunningLabels = async ({
  cwd,
  orders,
  rawIssues,
  host,
  forge,
  syncStatusLabels,
}: {
  cwd: string;
  orders: readonly ReconcileOrderInput[];
  rawIssues: readonly ReconcileIssueInput[];
  host: string;
  forge: Pick<ForgePort, 'setIssueLabels'>;
  syncStatusLabels: boolean;
}): Promise<string[]> => {
  if (!syncStatusLabels) return [];
  const warnings: string[] = [];
  const normalizedHost = normalizeHostSlug(host);
  const issuesByNumber = new Map(
    rawIssues.map((issue) => [issue.number, issue]),
  );
  for (const order of orders) {
    if (order.status !== 'queued' && order.status !== 'blocked') continue;
    if (order.issueNumber === null) continue;
    const issue = issuesByNumber.get(order.issueNumber);
    if (issue === undefined || issue.state !== 'open') continue;
    if (statusLabelFromLabels(issue.labels) !== 'running') continue;
    const labelHost = hostFromLabels(issue.labels);
    if (labelHost === null || normalizeHostSlug(labelHost) !== normalizedHost) {
      continue;
    }
    const transition = filterMissingTransition(
      issue.labels,
      statusTransitionOf(order.status, { host, planId: order.planId }),
    );
    if (transition.add.length === 0 && transition.remove.length === 0) continue;
    try {
      const labelWarnings = await forge.setIssueLabels({
        cwd,
        issueNumber: order.issueNumber,
        add: transition.add,
        remove: transition.remove,
      });
      warnings.push(...labelWarnings);
    } catch (error) {
      warnings.push(
        `issue #${order.issueNumber} stale running label reconcile failed: ${errorMessageOf(error)}`,
      );
    }
  }
  return warnings;
};
