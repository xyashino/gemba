import { listProjectsContract } from '@repo/contracts/projects.contract';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';
import { isPlaceholderProject, visibleProjects } from '#domain/projects.ts';

export const listProjectsProcedure = cliProcedure({
  schema: withZodSchema(listProjectsContract),
})({
  handler: (_input, ctx) => {
    const projects = ctx.store.listProjects();
    const items = projects.some(isPlaceholderProject)
      ? visibleProjects(projects, ctx.store.listOrders('default'))
      : projects;
    return {
      code: 200 as const,
      items,
    };
  },
});
