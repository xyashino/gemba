import { hostname } from 'node:os';
import { healthContract } from '@repo/contracts/factory.contract';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';
import { isPlaceholderProject, visibleProjects } from '#domain/projects.ts';

export const healthProcedure = cliProcedure({
  schema: withZodSchema(healthContract),
})({
  handler: (_input, ctx) => {
    const projects = ctx.store.listProjects();
    const visible = projects.some(isPlaceholderProject)
      ? visibleProjects(projects, ctx.store.listOrders('default'))
      : projects;
    return {
      code: 200 as const,
      host: hostname(),
      version: ctx.version,
      projectsCount: visible.length,
      pid: process.pid,
      eventSeq: ctx.store.latestEventSeq(),
      ...ctx.supervisor.status(),
    };
  },
});
