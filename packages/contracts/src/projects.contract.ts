import { idParams } from '@repo/contract-kit/fields';
import { errorResponse } from '@repo/contract-kit/reply';
import type { ZodContract } from '@repo/contract-kit/types';
import { z } from 'zod';

export const PROJECT_ADAPTERS = ['git-forge', 'dir'] as const;
export const DEFAULT_PROJECT_ID = 'default';

export const projectAdapterSchema = z.enum(PROJECT_ADAPTERS);

export const projectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  adapter: projectAdapterSchema,
  rootPath: z.string().min(1),
  maxCells: z.number().int().min(1),
  configJson: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export const createProjectInputSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(1),
  adapter: projectAdapterSchema.default('git-forge'),
  rootPath: z.string().min(1),
  maxCells: z.number().int().min(1).default(1),
  configJson: z.record(z.string(), z.unknown()).nullable().default(null),
});

export const updateProjectInputSchema = z.object({
  configJson: z.record(z.string(), z.unknown()).nullable().optional(),
});

export const listProjectsOutputSchema = z.object({
  code: z.literal(200),
  items: z.array(projectSchema),
});

export const createProjectContract = {
  in: { body: createProjectInputSchema },
  out: {
    201: z.object({
      code: z.literal(201),
      project: projectSchema,
    }),
    409: errorResponse(409, 'conflict'),
  },
} satisfies ZodContract;

export const listProjectsContract = {
  out: {
    200: listProjectsOutputSchema,
  },
} satisfies ZodContract;

export const getProjectContract = {
  in: { params: idParams },
  out: {
    200: z.object({
      code: z.literal(200),
      project: projectSchema,
    }),
    404: errorResponse(404, 'not_found'),
  },
} satisfies ZodContract;

export const updateProjectContract = {
  in: { params: idParams, body: updateProjectInputSchema },
  out: {
    200: z.object({
      code: z.literal(200),
      project: projectSchema,
    }),
    404: errorResponse(404, 'not_found'),
  },
} satisfies ZodContract;

export const deleteProjectContract = {
  in: {
    params: idParams,
    query: z.object({
      force: z
        .string()
        .transform((value) => value === 'true')
        .optional(),
    }),
  },
  out: {
    200: z.object({
      code: z.literal(200),
      deleted: z.boolean(),
    }),
    404: errorResponse(404, 'not_found'),
    409: errorResponse(409, 'invalid_state'),
  },
} satisfies ZodContract;

export type ProjectAdapter = z.infer<typeof projectAdapterSchema>;
export type Project = z.infer<typeof projectSchema>;
export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectInputSchema>;
export type ListProjectsOutput = z.infer<typeof listProjectsOutputSchema>;
