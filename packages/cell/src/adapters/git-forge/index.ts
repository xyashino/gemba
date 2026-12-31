import type { OrderArtifact } from '@repo/contracts/orders.contract';
import { orderBranchOf } from '@repo/line/branch';
import type { DeliveryAdapter } from '../../ports/delivery.port.ts';
import type { WorkspaceAdapter } from '../../ports/workspace.port.ts';
import {
  runDeliverStation,
  runEscalation,
  syncIssueStatusLabels,
} from '../../runtime/station-deliver.ts';
import {
  ensureWorktree,
  removeWorktree,
  runWorktreeHook,
  worktreePathOf,
} from '../../runtime/worktree.ts';

export const gitForgeWorkspaceAdapter: WorkspaceAdapter = {
  prepare: async (job, opts = {}) => {
    const workspace = await ensureWorktree(job, {
      changeover: opts.changeover ?? false,
    });
    const hookFailure = opts.runHook
      ? await runWorktreeHook(job, workspace)
      : null;
    return {
      cwd: workspace.path,
      workspace,
      hookFailure,
    };
  },
  reset: async (job) => {
    const path = worktreePathOf(job.repoRoot, job.assignment.order.slug);
    const branch =
      job.branch ??
      orderBranchOf(job.assignment.order.slug, job.assignment.order.type);
    if (await job.fs.exists(path)) {
      await job.git.worktreeRemove(job.repoRoot, path);
    }
    await job.git.deleteBranch(job.repoRoot, branch);
  },
  teardown: async (job, prepared) => {
    if (prepared === undefined) return;
    await removeWorktree(job, prepared.workspace).catch(() => undefined);
  },
};

export const gitForgeDeliveryAdapter: DeliveryAdapter = {
  deliver: async (job, prepared) => {
    const run = await runDeliverStation(job, prepared.workspace);
    const artifact: OrderArtifact | undefined =
      run.outcome.kind === 'passed' &&
      (run.outcome.prUrl !== undefined || run.outcome.prNumber !== undefined)
        ? {
            kind: 'pr',
            url: run.outcome.prUrl ?? null,
            number: run.outcome.prNumber ?? null,
            outcome: run.outcome.prNumber === undefined ? null : 'open',
          }
        : undefined;
    if (artifact !== undefined && run.outcome.kind === 'passed') {
      return {
        run: {
          ...run,
          outcome: { ...run.outcome, artifact },
        },
        artifact,
      };
    }
    return { run };
  },
  escalate: async (job) => {
    const run = await runEscalation(job);
    if (run.outcome.kind !== 'escalated') {
      return {
        run,
        outcome: {
          kind: 'escalated',
          issueUrl: null,
          draftPrUrl: null,
          warning: `unexpected escalation outcome: ${run.outcome.kind}`,
        },
      };
    }
    return { run, outcome: run.outcome };
  },
  syncStatus: (job, phase) => syncIssueStatusLabels(job, phase),
};
