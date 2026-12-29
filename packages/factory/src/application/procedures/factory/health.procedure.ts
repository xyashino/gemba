import { healthContract } from '@repo/contracts/factory.contract';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

export const healthProcedure = cliProcedure({
  schema: withZodSchema(healthContract),
})({
  handler: async (_input, ctx) => ({
    code: 200 as const,
    repoRoot: ctx.repoRoot,
    pid: process.pid,
    eventSeq: await ctx.store.latestEventSeq(),
    ...(await ctx.supervisor.status()),
  }),
});
