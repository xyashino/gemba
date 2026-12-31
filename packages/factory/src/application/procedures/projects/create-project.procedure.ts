import { createProjectContract } from '@repo/contracts/projects.contract';
import { nowOf } from '#application/core/context.ts';
import { Conflict } from '#application/core/error-handling.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

export const createProjectProcedure = cliProcedure({
  schema: withZodSchema(createProjectContract),
})({
  handler: ({ body }, ctx) => {
    const project = ctx.store.transaction(() => {
      const id = body.id ?? ctx.newId('proj');
      if (ctx.store.getProject(id) !== undefined) {
        throw new Conflict(`project id "${id}" already exists`);
      }
      if (ctx.store.findProjectByName(body.name) !== undefined) {
        throw new Conflict(`project name "${body.name}" already exists`);
      }
      if (ctx.store.findProjectByRoot(body.rootPath) !== undefined) {
        throw new Conflict(
          `project rootPath "${body.rootPath}" already exists`,
        );
      }
      const at = nowOf(ctx);
      const next = {
        id,
        name: body.name,
        adapter: body.adapter,
        rootPath: body.rootPath,
        maxCells: body.maxCells,
        configJson: body.configJson,
        createdAt: at,
        updatedAt: at,
      };
      ctx.store.createProject(next);
      return next;
    });
    return { code: 201 as const, project };
  },
});
