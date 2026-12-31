import { listProjectsContract } from '@repo/contracts/projects.contract';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

export const listProjectsProcedure = cliProcedure({
  schema: withZodSchema(listProjectsContract),
})({
  handler: (_input, ctx) => ({
    code: 200 as const,
    items: ctx.store.listProjects(),
  }),
});
