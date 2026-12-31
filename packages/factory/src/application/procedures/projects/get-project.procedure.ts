import { getProjectContract } from '@repo/contracts/projects.contract';
import { NotFound } from '#application/core/error-handling.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

export const getProjectProcedure = cliProcedure({
  schema: withZodSchema(getProjectContract),
})({
  handler: ({ params }, ctx) => {
    const project = ctx.store.getProject(params.id);
    if (project === undefined) {
      throw new NotFound(`project ${params.id} missing`);
    }
    return { code: 200 as const, project };
  },
});
