import type {
  ForgeCheckState,
  ForgeCheckSummary,
  ForgeControlPort,
  ForgeInboxIssue,
  ForgeOpenPr,
} from '@repo/fleet/ports/forge-control.port';
import { createForge } from '@repo/forge/client';
import { createGitClient } from '@repo/forge/git';
import type { ForgeIssue, ForgePrSummary, PrCheck } from '@repo/forge/types';
import { parseOrderBranch } from '@repo/line/branch';
import {
  hostFromLabels,
  planFromLabels,
  statusLabelFromLabels,
  statusTransitionOf,
  unlockRemovalsOf,
} from '@repo/line/claim-labels';
import { parseOrderIssue, slugifyIssueTitle } from '@repo/line/order';
import { createNodeFs } from '@repo/os-kit/fs/node-fs';
import { createProcessAdapter } from '@repo/os-kit/process/spawn';
import { createTtlCache } from './ttl-cache.ts';
import { DEFAULT_ORDER_LABEL, UnknownRepoError } from './types.ts';
import type { ForgeControlDeps, ForgePort, RepoBinding } from './types.ts';

const errorMessageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const createDefaultForge = (): ForgePort =>
  createForge({ process: createProcessAdapter(), fs: createNodeFs() });

const createDefaultGit = () =>
  createGitClient(createProcessAdapter(), createNodeFs());

const aggregateCheckState = (checks: readonly PrCheck[]): ForgeCheckState => {
  if (checks.length === 0) return 'none';
  if (checks.some((check) => check.outcome === 'failing')) return 'failing';
  if (checks.some((check) => check.outcome === 'pending')) return 'pending';
  return 'passing';
};

const toInboxIssue = (repoKey: string, issue: ForgeIssue): ForgeInboxIssue => {
  const host = hostFromLabels(issue.labels);
  const status = statusLabelFromLabels(issue.labels);
  const labelPlanId = planFromLabels(issue.labels);
  try {
    const parsed = parseOrderIssue(issue);
    return {
      repoKey,
      issueNumber: issue.number,
      issueUrl: issue.url,
      slug: parsed.slug,
      state: issue.state,
      title: parsed.title,
      line: parsed.line,
      priority: parsed.priority,
      parentSlug: parsed.parentSlug,
      planId: parsed.planId ?? labelPlanId,
      host,
      status,
      error: null,
      body: parsed.body,
    };
  } catch (error) {
    return {
      repoKey,
      issueNumber: issue.number,
      issueUrl: issue.url,
      slug: slugifyIssueTitle(issue.number, issue.title),
      state: issue.state,
      title: issue.title,
      planId: labelPlanId,
      host,
      status,
      error: errorMessageOf(error),
      body: issue.body,
    };
  }
};

const toOpenPr = (repoKey: string, pr: ForgePrSummary): ForgeOpenPr => ({
  repoKey,
  number: pr.number,
  url: pr.url,
  title: pr.title,
  state: pr.state,
  isDraft: pr.isDraft,
  mergeable: pr.mergeable,
  headBranch: pr.headBranch,
  baseBranch: pr.baseBranch,
  updatedAt: pr.updatedAt,
  orderSlug: parseOrderBranch(pr.headBranch)?.slug ?? null,
  orderStatus: null,
});

export const createForgeControl = (
  deps: ForgeControlDeps,
): ForgeControlPort => {
  const cache = createTtlCache({ ttlMs: deps.cacheTtlMs, now: deps.now });
  const defaultForgeForRepo = (): ForgePort => createDefaultForge();
  const createForgeForRepo = deps.createForgeForRepo ?? defaultForgeForRepo;
  let defaultGit: ReturnType<typeof createDefaultGit> | null = null;
  const gitOf = () => {
    if (defaultGit === null) defaultGit = createDefaultGit();
    return defaultGit;
  };
  const acquireLock =
    deps.acquireLock ??
    (async (repoPath: string, lockRef: string) => {
      const git = gitOf();
      const baseSha = await git.headSha(repoPath);
      return git.acquireRemoteLock(repoPath, lockRef, baseSha);
    });
  const releaseLock =
    deps.releaseLock ??
    (async (repoPath: string, lockRef: string) => {
      await gitOf().releaseRemoteLock(repoPath, lockRef);
    });

  const requireBinding = (repoKey: string): RepoBinding => {
    const binding = deps.resolveRepo(repoKey);
    if (binding === null) throw new UnknownRepoError(repoKey);
    return binding;
  };

  const listOpenPrs: ForgeControlPort['listOpenPrs'] = async (
    repoKey,
    opts,
  ) => {
    const binding = requireBinding(repoKey);
    return cache.getOrLoad(
      binding.repoKey,
      'openPrs',
      async () => {
        const forge = createForgeForRepo(binding);
        const prs = await forge.listPrs(binding.repoPath, {
          state: 'open',
          ...(binding.baseBranch === undefined
            ? {}
            : { baseBranch: binding.baseBranch }),
        });
        return prs.map((pr) => toOpenPr(binding.repoKey, pr));
      },
      opts,
    );
  };

  return {
    listInbox: async (repoKey, opts) => {
      const binding = requireBinding(repoKey);
      return cache.getOrLoad(
        binding.repoKey,
        'inbox',
        async () => {
          const forge = createForgeForRepo(binding);
          const issues = await forge.listIssues(binding.repoPath, {
            state: 'open',
            label: binding.orderLabel ?? DEFAULT_ORDER_LABEL,
          });
          return issues.map((issue) => toInboxIssue(binding.repoKey, issue));
        },
        opts,
      );
    },
    listOpenPrs,
    getChecks: async (repoKey, opts) => {
      const binding = requireBinding(repoKey);
      return cache.getOrLoad(
        binding.repoKey,
        'checks',
        async () => {
          const forge = createForgeForRepo(binding);
          const openPrs = await listOpenPrs(repoKey, opts);
          const orderPrs = openPrs.filter(
            (pr): pr is ForgeOpenPr & { orderSlug: string } =>
              pr.orderSlug !== null,
          );
          const summaries: ForgeCheckSummary[] = [];
          for (const pr of orderPrs) {
            try {
              const checks = await forge.getPrChecks(
                binding.repoPath,
                pr.number,
              );
              summaries.push({
                repoKey: binding.repoKey,
                slug: pr.orderSlug,
                prNumber: pr.number,
                state: aggregateCheckState(checks),
              });
            } catch {
              summaries.push({
                repoKey: binding.repoKey,
                slug: pr.orderSlug,
                prNumber: pr.number,
                state: 'unknown',
              });
            }
          }
          return summaries;
        },
        opts,
      );
    },
    claimAndLabel: async ({ repoKey, issueNumber, host, planId, lockRef }) => {
      const binding = requireBinding(repoKey);
      const outcome = await acquireLock(binding.repoPath, lockRef);
      if (outcome === 'already_locked') {
        return { status: 'already_locked', lockRef };
      }
      const warnings: string[] = [];
      try {
        const forge = createForgeForRepo(binding);
        const transition = statusTransitionOf('queued', { host, planId });
        const labelWarnings = await forge.setIssueLabels({
          cwd: binding.repoPath,
          issueNumber,
          add: transition.add,
          remove: transition.remove,
        });
        warnings.push(...labelWarnings);
      } catch (error) {
        warnings.push(
          `failed to update labels for #${issueNumber}: ${errorMessageOf(error)}`,
        );
      }
      cache.invalidate(binding.repoKey, 'inbox');
      return { status: 'acquired', warnings };
    },
    unlockClaim: async ({ repoKey, issueNumber, lockRef }) => {
      const binding = requireBinding(repoKey);
      const warnings: string[] = [];
      try {
        await releaseLock(binding.repoPath, lockRef);
      } catch (error) {
        warnings.push(
          `failed to release lock ${lockRef}: ${errorMessageOf(error)}`,
        );
      }
      try {
        const forge = createForgeForRepo(binding);
        const issue = await forge.getIssue(binding.repoPath, issueNumber);
        const remove = unlockRemovalsOf(issue.labels);
        if (remove.length > 0) {
          const labelWarnings = await forge.setIssueLabels({
            cwd: binding.repoPath,
            issueNumber,
            remove,
          });
          warnings.push(...labelWarnings);
        }
      } catch (error) {
        warnings.push(
          `failed to clear labels for #${issueNumber}: ${errorMessageOf(error)}`,
        );
      }
      cache.invalidate(binding.repoKey, 'inbox');
      return { warnings };
    },
    rebasePr: async ({ repoKey, slug, prNumber }) => {
      const binding = requireBinding(repoKey);
      const outcome = await deps.rebaseRunner.runRebase({
        repoPath: binding.repoPath,
        slug,
        prNumber,
      });
      cache.invalidate(binding.repoKey, 'openPrs');
      cache.invalidate(binding.repoKey, 'checks');
      return outcome;
    },
  };
};
