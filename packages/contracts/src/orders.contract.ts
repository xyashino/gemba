import {
  idParams,
  pageOut,
  paginationIn,
  slugSchema,
  titleSchema,
} from '@repo/contract-kit/fields';
import { errorResponse } from '@repo/contract-kit/reply';
import type { ZodContract } from '@repo/contract-kit/types';
import { z } from 'zod';
import {
  evidenceKindSchema,
  orderPrioritySchema,
  orderStatusSchema,
  orderTypeSchema,
  prOutcomeSchema,
  stepStatusSchema,
} from './enums.ts';
import { DEFAULT_PROJECT_ID } from './projects.contract.ts';

/** What a passed station proved: a gate command, or the audit verdict, at a commit. */
export const evidenceSchema = z.object({
  kind: evidenceKindSchema,
  name: z.string().min(1),
  commit: z.string().min(1),
  flaky: z.boolean().optional(),
  retries: z.number().int().min(0).optional(),
});

export const orderStepSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1).default(DEFAULT_PROJECT_ID),
  orderId: z.string().min(1),
  stationId: z.string().min(1),
  status: stepStatusSchema,
  attemptsUsed: z.number().int().min(0),
  maxAttempts: z.number().int().min(1),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});

export const orderRunOptionsSchema = z.object({
  deliver: z.boolean().optional(),
  baseRef: z.string().min(1).optional(),
  branch: z.string().min(1).optional(),
  replacesSha: z.string().min(1).optional(),
  skipOrderRemoval: z.boolean().optional(),
  skipMemoryAutoUpdate: z.boolean().optional(),
  fallbackLine: z
    .object({
      name: z.string().min(1),
      text: z.string().min(1),
    })
    .optional(),
});

export const orderInputJsonSchema = z.record(z.string(), z.unknown());

export const orderArtifactSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('pr'),
    url: z.url().nullable(),
    number: z.number().int().positive().nullable(),
    outcome: prOutcomeSchema.nullable(),
  }),
  z.object({
    kind: z.literal('dir'),
    path: z.string().min(1),
    summary: z.string().optional(),
  }),
  z.object({
    kind: z.literal('custom'),
    data: z.record(z.string(), z.unknown()),
  }),
]);

export const workOrderSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1).default(DEFAULT_PROJECT_ID),
  slug: slugSchema,
  title: titleSchema,
  body: z.string(),
  line: z.string().min(1),
  type: orderTypeSchema.nullable(),
  priority: orderPrioritySchema,
  status: orderStatusSchema,
  parentSlug: slugSchema.nullable(),
  planId: z.string().min(1).nullable(),
  externalRef: z.string().min(1).nullable().default(null),
  inputJson: orderInputJsonSchema.nullable().default(null),
  artifactJson: orderArtifactSchema.nullable().default(null),
  issueNumber: z.number().int().positive().nullable().default(null),
  issueUrl: z.url().nullable().default(null),
  prUrl: z.url().nullable(),
  prNumber: z.number().int().positive().nullable(),
  prOutcome: prOutcomeSchema.nullable(),
  resetWorkspace: z.boolean().default(false),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  startedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  mergedAt: z.string().nullable(),
  runOptions: orderRunOptionsSchema.nullable().default(null),
});

export const waitingOnSchema = z
  .object({ slug: slugSchema, status: orderStatusSchema })
  .nullable();

export const listOrdersContract = {
  in: {
    query: paginationIn.extend({
      projectId: z.string().min(1).optional(),
      status: orderStatusSchema.optional(),
      planId: z.string().min(1).optional(),
      since: z.string().min(1).optional(),
      until: z.string().min(1).optional(),
    }),
  },
  out: {
    200: pageOut(workOrderSchema.extend({ waitingOn: waitingOnSchema })),
  },
} satisfies ZodContract;

export const cancelOrderContract = {
  in: { params: idParams },
  out: {
    200: z.object({ code: z.literal(200), order: workOrderSchema }),
    404: errorResponse(404, 'not_found'),
    409: errorResponse(409, 'invalid_state'),
  },
} satisfies ZodContract;

export const importOrdersContract = {
  in: {
    body: z.object({
      projectId: z.string().min(1).optional(),
      orders: z.array(
        z.object({
          slug: slugSchema,
          title: titleSchema,
          body: z.string(),
          line: z.string().min(1),
          type: orderTypeSchema.nullable().default(null),
          priority: orderPrioritySchema.default('medium'),
          parentSlug: slugSchema.nullable().default(null),
          planId: z.string().min(1).nullable().default(null),
          externalRef: z.string().min(1).nullable().optional(),
          inputJson: orderInputJsonSchema.nullable().optional(),
          issueNumber: z.number().int().positive().nullable().default(null),
          issueUrl: z.url().nullable().default(null),
          runOptions: orderRunOptionsSchema.nullable().optional(),
        }),
      ),
      cancelIssueNumbers: z.array(z.number().int().positive()).optional(),
      activeIssueNumbers: z.array(z.number().int().positive()).optional(),
    }),
  },
  out: {
    200: z.object({
      code: z.literal(200),
      imported: z.number().int().min(0),
      updated: z.number().int().min(0).default(0),
      cancelled: z.number().int().min(0).default(0),
      skipped: z.number().int().min(0),
    }),
    404: errorResponse(404, 'not_found'),
    422: z.union([
      errorResponse(422, 'invalid_order_graph'),
      errorResponse(422, 'secret_found'),
    ]),
  },
} satisfies ZodContract;

export const syncPrsContract = {
  in: {
    body: z.object({
      projectId: z.string().min(1).optional(),
      updates: z.array(
        z.object({
          slug: slugSchema,
          outcome: z.enum(['merged', 'closed']),
        }),
      ),
    }),
  },
  out: {
    200: z.object({
      code: z.literal(200),
      updated: z.array(
        z.object({ slug: slugSchema, status: orderStatusSchema }),
      ),
      skipped: z.array(z.string()),
    }),
  },
} satisfies ZodContract;

export type OrderRunOptions = z.infer<typeof orderRunOptionsSchema>;
export type OrderInputJson = z.infer<typeof orderInputJsonSchema>;
export type OrderArtifact = z.infer<typeof orderArtifactSchema>;
export type Evidence = z.infer<typeof evidenceSchema>;
export type OrderStep = z.infer<typeof orderStepSchema>;
export type WorkOrder = z.infer<typeof workOrderSchema>;
export type WaitingOn = z.infer<typeof waitingOnSchema>;
