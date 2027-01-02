import { updateProjectContract } from '@repo/contracts/projects.contract';
import { nowOf } from '#application/core/context.ts';
import { NotFound } from '#application/core/error-handling.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

export const updateProjectProcedure = cliProcedure({
  schema: withZodSchema(updateProjectContract),
})({
  handler: ({ params, body }, ctx) => {
    const project = ctx.store.transaction(() => {
      const existing = ctx.store.getProject(params.id);
      if (existing === undefined) {
        throw new NotFound(`project ${params.id} missing`);
      }
      const next = {
        ...existing,
        configJson:
          body.configJson === undefined ? existing.configJson : body.configJson,
        updatedAt: nowOf(ctx),
      };
      ctx.store.updateProject(params.id, {
        configJson: next.configJson,
        updatedAt: next.updatedAt,
      });
      return next;
    });
    return { code: 200 as const, project };
  },
});
