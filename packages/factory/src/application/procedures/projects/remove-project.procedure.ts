import { deleteProjectContract } from '@repo/contracts/projects.contract';
import { InvalidState, NotFound } from '#application/core/error-handling.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

export const removeProjectProcedure = cliProcedure({
  schema: withZodSchema(deleteProjectContract),
})({
  handler: ({ params, query }, ctx) => {
    const project = ctx.store.getProject(params.id);
    if (project === undefined) {
      throw new NotFound(`project ${params.id} missing`);
    }
    const active = ctx.store.activeJobs(params.id);
    if (query.force !== true && active.length > 0) {
      throw new InvalidState(
        `project ${params.id} has ${active.length} active job(s); pass ?force=true to delete`,
      );
    }
    const deleted = ctx.store.deleteProject(params.id);
    return { code: 200 as const, deleted };
  },
});
