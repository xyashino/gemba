import { completeJobContract } from '@repo/contracts/jobs.contract';
import {
  Forbidden,
  InvalidState,
  NotFound,
} from '#application/core/error-handling.ts';
import { cellProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';
import { settleJob } from '#application/services/orders/settle-job.ts';

export const completeJobProcedure = cellProcedure({
  schema: withZodSchema(completeJobContract),
})({
  handler: async ({ params: { id }, body }, ctx) => {
    if (ctx.principal.cellId !== body.cellId) {
      throw new Forbidden('token of another Cell');
    }
    const job = await ctx.store.transaction(async () => {
      const running = await ctx.store.findJob(id);
      if (running === undefined) throw new NotFound(`job ${id} missing`);
      if (running.status !== 'running' || running.cellId !== body.cellId) {
        throw new InvalidState(`job ${id} is not running on ${body.cellId}`);
      }
      return settleJob(ctx, running, body);
    });
    if (ctx.supervisor.isStopping(body.cellId)) {
      void ctx.supervisor.reconcile().catch(() => undefined);
    }
    return { code: 200 as const, job };
  },
});
