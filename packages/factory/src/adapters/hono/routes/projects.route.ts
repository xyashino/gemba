import { Hono } from 'hono';
import { honoAdapter } from '../adapter.ts';
import type { AppEnv } from '../types.ts';
import { createProjectProcedure } from '#application/procedures/projects/create-project.procedure.ts';
import { getProjectProcedure } from '#application/procedures/projects/get-project.procedure.ts';
import { listProjectsProcedure } from '#application/procedures/projects/list-projects.procedure.ts';
import { removeProjectProcedure } from '#application/procedures/projects/remove-project.procedure.ts';
import { updateProjectProcedure } from '#application/procedures/projects/update-project.procedure.ts';

export const projectsRoute = new Hono<AppEnv>()
  .post('/', honoAdapter(createProjectProcedure))
  .get('/', honoAdapter(listProjectsProcedure))
  .get('/:id', honoAdapter(getProjectProcedure))
  .patch('/:id', honoAdapter(updateProjectProcedure))
  .delete('/:id', honoAdapter(removeProjectProcedure));
