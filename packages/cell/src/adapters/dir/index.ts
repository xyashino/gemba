import { join } from 'node:path';
import type { OrderArtifact } from '@repo/contracts/orders.contract';
import { CELL_DIR } from '@repo/line/runtime-paths';
import type { DeliveryAdapter } from '../../ports/delivery.port.ts';
import type { WorkspaceAdapter } from '../../ports/workspace.port.ts';

const DIR_BASE_SHA = 'dir';

const orderDirOf = (repoRoot: string, slug: string): string =>
  join(repoRoot, CELL_DIR, 'orders', slug);

export const dirWorkspaceAdapter: WorkspaceAdapter = {
  prepare: async (job) => {
    const path = job.repoRoot;
    return {
      cwd: path,
      workspace: {
        path,
        branch: '',
        baseBranch: '',
        baseSha: DIR_BASE_SHA,
      },
      hookFailure: null,
    };
  },
  reset: async (job) => {
    await job.fs.removeDir(orderDirOf(job.repoRoot, job.assignment.order.slug));
  },
  teardown: async () => undefined,
};

export const dirDeliveryAdapter: DeliveryAdapter = {
  deliver: async (job, prepared, summary) => {
    const artifact: OrderArtifact = {
      kind: 'dir',
      path: prepared.cwd,
      summary: summary?.note ?? `delivered ${job.assignment.order.slug}`,
    };
    return {
      artifact,
      run: {
        outcome: {
          kind: 'passed',
          summary: artifact.summary,
          artifact,
        },
      },
    };
  },
  escalate: async (_job, incident) => {
    const outcome = {
      kind: 'escalated' as const,
      issueUrl: null,
      draftPrUrl: null,
      warning: incident?.summary ?? null,
    };
    return {
      run: { outcome },
      outcome,
    };
  },
};
