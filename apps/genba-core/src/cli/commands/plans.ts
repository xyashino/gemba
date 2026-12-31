import {
  hostFromLabels,
  normalizeHostSlug,
  planFromLabels,
  planLockRefOf,
  resolveHostSlug,
  statusLabelFromLabels,
  statusTransitionOf,
  unlockRemovalsOf,
} from '@repo/line/claim-labels';
import { parseOrderIssue, resolveIssueOrderRefs } from '@repo/line/order';
import type { ParsedIssueOrder } from '@repo/line/order';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError, manifestOf, repoRootOf } from '../context.ts';
import { ensureDaemon, resolveProjectOf } from '../daemon-link.ts';
import { allOrders } from '../services/factory-queries.ts';
import {
  knownByIssueOf,
  submitOrderBatch,
} from '../services/issue-orders-sync.ts';
import type { ForgeIssueItem } from '../services/issue-orders-sync.ts';

export type PlanCommandOptions = {
  project?: string;
  json: boolean;
};

const planIdOfIssue = (
  issue: ForgeIssueItem,
  defaultLine: string,
): string | null => {
  const fromLabel = planFromLabels(issue.labels);
  if (fromLabel !== null) return fromLabel;
  try {
    return parseOrderIssue(issue, defaultLine).planId;
  } catch {
    return null;
  }
};

const validatePlanId = (raw: string): string => {
  const trimmed = raw.trim();
  if (trimmed === '') {
    throw new CliError('plan id is required');
  }
  return trimmed;
};

export const runPlanImport = async (
  deps: CliDeps,
  rawPlanId: string,
  options: PlanCommandOptions,
): Promise<number> => {
  const planId = validatePlanId(rawPlanId);
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const forge = deps.forgeOf(manifest);
  const host = resolveHostSlug();
  const normalizedHost = normalizeHostSlug(host);
  const openIssues = await forge.listIssues(root, {
    label: manifest.orders.label,
    state: 'open',
  });
  const planIssues = openIssues.filter(
    (issue) => planIdOfIssue(issue, manifest.defaults.line) === planId,
  );
  if (planIssues.length === 0) {
    const empty = {
      planId,
      host,
      lockRef: planLockRefOf(planId),
      imported: 0,
      updated: 0,
      cancelled: 0,
      skipped: 0,
      issues: [],
      warnings: [],
    };
    if (options.json) {
      deps.out(JSON.stringify(empty, null, 2));
    } else {
      deps.out(`no open issues found for plan ${planId}`);
    }
    return EXIT.ok;
  }

  for (const issue of planIssues) {
    const owner = hostFromLabels(issue.labels);
    if (owner !== null && normalizeHostSlug(owner) !== normalizedHost) {
      throw new CliError(
        `plan "${planId}" is already claimed by another host (${owner})`,
      );
    }
  }

  const hasOnlyNonQueued = planIssues.every((issue) => {
    try {
      return parseOrderIssue(issue, manifest.defaults.line).status !== 'queued';
    } catch {
      return false;
    }
  });
  if (hasOnlyNonQueued) {
    const empty = {
      planId,
      host,
      lockRef: planLockRefOf(planId),
      imported: 0,
      updated: 0,
      cancelled: 0,
      skipped: 0,
      issues: [],
      warnings: [],
    };
    if (options.json) {
      deps.out(JSON.stringify(empty, null, 2));
    } else {
      deps.out(`no queued issues found for plan ${planId}`);
    }
    return EXIT.ok;
  }

  const lockRef = planLockRefOf(planId);
  const baseSha = await deps.git.headSha(root);
  const lockOutcome = await deps.git.acquireRemoteLock(root, lockRef, baseSha);
  if (lockOutcome === 'already_locked') {
    throw new CliError(
      `plan "${planId}" is already claimed by another host (${lockRef})`,
    );
  }

  let parsed: ParsedIssueOrder[];
  try {
    const { api } = await ensureDaemon(deps);
    const project = await resolveProjectOf(deps, api, options.project);
    const knownSlugsByIssue = knownByIssueOf(
      await allOrders(api, { projectId: project.id }),
    );
    parsed = resolveIssueOrderRefs(
      planIssues.map((issue) => {
        const order = parseOrderIssue(
          issue,
          manifest.defaults.line,
          knownSlugsByIssue,
        );
        return { ...order, planId };
      }),
      knownSlugsByIssue,
    );
    const queued = parsed.filter((order) => order.status === 'queued');
    const submitted = await submitOrderBatch(api, queued, {
      projectId: project.id,
    });
    const warnings: string[] = [];
    if (manifest.orders.syncStatusLabels) {
      const transition = statusTransitionOf('queued', { host, planId });
      for (const order of queued) {
        try {
          const labelWarnings = await forge.setIssueLabels({
            cwd: root,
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
    }
    const result = {
      planId,
      host,
      lockRef,
      imported: submitted.imported,
      updated: submitted.updated,
      cancelled: submitted.cancelled,
      skipped: submitted.skipped,
      issues: queued.map((order) => order.issueNumber),
      warnings,
    };
    if (options.json) {
      deps.out(JSON.stringify(result, null, 2));
      return EXIT.ok;
    }
    deps.out(
      `claimed plan ${planId} on ${host}: imported ${submitted.imported}, updated ${submitted.updated}, already known ${submitted.skipped}`,
    );
    for (const warning of warnings) {
      deps.err(`warning: ${warning}`);
    }
    return EXIT.ok;
  } catch (error) {
    await deps.git.releaseRemoteLock(root, lockRef).catch(() => undefined);
    throw error;
  }
};

export const runPlanUnlock = async (
  deps: CliDeps,
  rawPlanId: string,
  options: PlanCommandOptions,
): Promise<number> => {
  const planId = validatePlanId(rawPlanId);
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const lockRef = planLockRefOf(planId);
  await deps.git.releaseRemoteLock(root, lockRef);
  const forge = deps.forgeOf(manifest);
  const openIssues = await forge.listIssues(root, {
    label: manifest.orders.label,
    state: 'open',
  });
  const planIssues = openIssues.filter(
    (issue) =>
      planIdOfIssue(issue, manifest.defaults.line) === planId &&
      statusLabelFromLabels(issue.labels) !== 'delivered',
  );
  const unlockedIssues: number[] = [];
  const warnings: string[] = [];
  for (const issue of planIssues) {
    const remove = unlockRemovalsOf(issue.labels).filter((label) =>
      issue.labels.includes(label),
    );
    if (remove.length === 0) continue;
    try {
      const labelWarnings = await forge.setIssueLabels({
        cwd: root,
        issueNumber: issue.number,
        remove,
      });
      warnings.push(...labelWarnings);
      unlockedIssues.push(issue.number);
    } catch (error) {
      warnings.push(
        `issue #${issue.number} label cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  const result = {
    planId,
    lockRef,
    unlocked: true,
    issues: unlockedIssues,
    warnings,
  };
  if (options.json) {
    deps.out(JSON.stringify(result, null, 2));
    return EXIT.ok;
  }
  deps.out(
    `unlocked plan ${planId} (${lockRef}), cleaned ${unlockedIssues.length} issue(s)`,
  );
  for (const warning of warnings) {
    deps.err(`warning: ${warning}`);
  }
  return EXIT.ok;
};
