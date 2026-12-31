import { syncPrsContract } from '@repo/contracts/orders.contract';
import type { z } from 'zod';
import type { FactoryContext } from '#application/core/context.ts';
import { nowOf } from '#application/core/context.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

type SyncInput = z.output<typeof syncPrsContract.in.body>;
type SyncOutput = Omit<z.output<(typeof syncPrsContract.out)[200]>, 'code'>;

const syncPrs = (
  context: FactoryContext,
  { projectId, updates }: SyncInput,
): SyncOutput => {
  const at = nowOf(context);
  const updated: {
    projectId: string;
    slug: string;
    status: SyncOutput['updated'][number]['status'];
  }[] = [];
  const skipped: string[] = [];
  context.store.transaction(() => {
    for (const { slug, outcome } of updates) {
      const order = context.store.findOrder(slug, projectId);
      if (order === undefined || order.status !== 'delivered') {
        skipped.push(slug);
        continue;
      }
      context.store.updateOrder(order.id, {
        status: outcome,
        prOutcome: outcome,
        ...(order.artifactJson?.kind === 'pr'
          ? { artifactJson: { ...order.artifactJson, outcome } }
          : {}),
        mergedAt: outcome === 'merged' ? at : null,
        updatedAt: at,
      });
      updated.push({ projectId: order.projectId, slug, status: outcome });
    }
  });
  for (const entry of updated) {
    context.publish({
      type: 'order',
      at,
      projectId: entry.projectId,
      order: entry.slug,
      status: entry.status,
    });
  }
  return {
    updated: updated.map(({ slug, status }) => ({ slug, status })),
    skipped,
  };
};

export const syncPrsProcedure = cliProcedure({
  schema: withZodSchema(syncPrsContract),
})({
  handler: ({ body }, ctx) => ({ code: 200 as const, ...syncPrs(ctx, body) }),
});
