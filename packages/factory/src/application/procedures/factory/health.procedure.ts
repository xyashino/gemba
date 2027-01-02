import { hostname } from 'node:os';
import { healthContract } from '@repo/contracts/factory.contract';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

export const healthProcedure = cliProcedure({
  schema: withZodSchema(healthContract),
})({
  handler: (_input, ctx) => ({
    code: 200 as const,
    host: hostname(),
    version: ctx.version,
    projectsCount: ctx.store.listProjects().length,
    pid: process.pid,
    eventSeq: ctx.store.latestEventSeq(),
    ...ctx.supervisor.status(),
  }),
});
