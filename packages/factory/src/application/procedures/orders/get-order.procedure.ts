import { getOrderContract } from '@repo/contracts/jobs.contract';
import { NotFound } from '#application/core/error-handling.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';
import { waitingOnOf } from '#domain/waiting-on.ts';

export const getOrderProcedure = cliProcedure({
  schema: withZodSchema(getOrderContract),
})({
  handler: async ({ params }, ctx) => {
    const order = await ctx.store.findOrder(params.id);
    if (order === undefined) throw new NotFound(`order ${params.id} missing`);
    const parent =
      order.parentSlug === null
        ? undefined
        : await ctx.store.findOrder(order.parentSlug);
    return {
      code: 200 as const,
      order,
      waitingOn: waitingOnOf(order, () => parent),
      steps: await ctx.store.stepsOf(order.id),
      jobs: await ctx.store.jobsOf(order.id),
    };
  },
});
