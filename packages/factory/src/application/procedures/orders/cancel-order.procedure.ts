import { cancelOrderContract } from '@repo/contracts/orders.contract';
import type { StoredOrder } from '#application/ports/store.port.ts';
import type { FactoryContext } from '#application/core/context.ts';
import { InvalidState, NotFound } from '#application/core/error-handling.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';
import { applyDecision } from '#application/services/orders/apply-decision.ts';
import { cancelQueuedDescendants } from '#application/services/orders/cancel-queued-descendants.ts';

const FINISHED = ['delivered', 'merged', 'closed', 'cancelled'];

const cancelOrder = (
  context: FactoryContext,
  key: string,
): Promise<StoredOrder> =>
  context.store.transaction(async () => {
    const order = await context.store.findOrder(key);
    if (order === undefined) {
      throw new NotFound(`order ${key} missing`);
    }
    if (FINISHED.includes(order.status)) {
      throw new InvalidState(`order is ${order.status}`);
    }
    await applyDecision(context, order, {
      steps: [],
      orderStatus: 'cancelled',
      incident: { resolution: 'cancel', resolved: true },
    });
    await cancelQueuedDescendants(context, order);
    return (await context.store.findOrder(order.id))!;
  });

export const cancelOrderProcedure = cliProcedure({
  schema: withZodSchema(cancelOrderContract),
})({
  handler: async ({ params: { id } }, ctx) => {
    const target = await ctx.store.findOrder(id);
    const job = (await ctx.store.activeJobs()).find(
      (entry) => entry.orderId === target?.id,
    );
    if (job !== undefined) await ctx.supervisor.stopCellOfJob(job.id);
    const order = await cancelOrder(ctx, id);
    void ctx.supervisor.reconcile();
    return { code: 200 as const, order };
  },
});
