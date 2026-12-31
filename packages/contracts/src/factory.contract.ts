import { errorResponse } from '@repo/contract-kit/reply';
import type { ZodContract } from '@repo/contract-kit/types';
import { z } from 'zod';
import { orderStatusSchema } from './enums.ts';
import { factoryEventSchema } from './events.contract.ts';
import { incidentSchema } from './incidents.contract.ts';
import { tokenUsageSchema } from './jobs.contract.ts';
import { waitingOnSchema, workOrderSchema } from './orders.contract.ts';

const countSchema = z.number().int().min(0);

const cellEventKindSchema = z.enum([
  'status',
  'turn',
  'foreground',
  'finished',
  'lost',
  'restarted',
]);

const cellEventBodySchema = z.object({
  orderId: z.string().min(1).optional(),
  stationId: z.string().min(1).optional(),
  kind: cellEventKindSchema,
  state: z.string().min(1).optional(),
  turn: z.number().int().min(0).optional(),
  detail: z.string().optional(),
});

const cellViewSchema = z.object({
  cellId: z.string().min(1),
  pid: z.number().int().positive(),
  state: z.enum(['idle', 'running', 'draining']),
  jobId: z.string().nullable(),
  startedAt: z.string().min(1),
});

const fleetShape = {
  desired: z.number().int().min(0),
  crashLoop: z.boolean(),
  cells: z.array(cellViewSchema),
};

const ordersByStatusSchema = z.object({
  queued: countSchema,
  running: countSchema,
  blocked: countSchema,
  delivered: countSchema,
  merged: countSchema,
  closed: countSchema,
  cancelled: countSchema,
});

const statsTotalsSchema = z.object({
  orders: countSchema,
  ordersByStatus: ordersByStatusSchema,
  jobs: countSchema,
  passedJobs: countSchema,
  failedJobs: countSchema,
  envErrorJobs: countSchema,
  retries: countSchema,
  flakyChecks: countSchema,
  durationMs: countSchema,
  costUsd: z.number().min(0),
  usage: tokenUsageSchema,
  missingCostJobs: countSchema,
  missingUsageJobs: countSchema,
});

const lineStatsSchema = z.object({
  line: z.string().min(1),
  orders: countSchema,
  delivered: countSchema,
  merged: countSchema,
  closed: countSchema,
  blocked: countSchema,
  jobs: countSchema,
  passedJobs: countSchema,
  failedJobs: countSchema,
  envErrorJobs: countSchema,
  passRate: z.number().min(0).max(1).nullable(),
  retries: countSchema,
  flakyChecks: countSchema,
  durationMs: countSchema,
  costUsd: z.number().min(0),
  usage: tokenUsageSchema,
  missingCostJobs: countSchema,
  missingUsageJobs: countSchema,
});

const runnerModelStatsSchema = z.object({
  runner: z.string().nullable(),
  model: z.string().nullable(),
  jobs: countSchema,
  failures: countSchema,
  envErrorJobs: countSchema,
  durationMs: countSchema,
  costUsd: z.number().min(0),
  usage: tokenUsageSchema,
  missingCostJobs: countSchema,
  missingUsageJobs: countSchema,
});

const topOrderStatsSchema = z.object({
  slug: z.string().min(1),
  title: z.string().min(1),
  line: z.string().min(1),
  status: orderStatusSchema,
  jobs: countSchema,
  retries: countSchema,
  durationMs: countSchema,
  costUsd: z.number().min(0),
  usage: tokenUsageSchema,
});

const snapshotHealthSchema = z.object({
  host: z.string().min(1),
  projectsCount: countSchema,
  pid: z.number().int().positive(),
  eventSeq: countSchema,
  ...fleetShape,
});

const snapshotOrderSchema = workOrderSchema.extend({
  waitingOn: waitingOnSchema,
});

export const healthContract = {
  out: {
    200: z.object({
      code: z.literal(200),
      host: z.string().min(1),
      projectsCount: countSchema,
      pid: z.number().int().positive(),
      eventSeq: countSchema,
      ...fleetShape,
    }),
  },
} satisfies ZodContract;

export const scaleCellsContract = {
  in: {
    body: z.object({
      count: z.number().int().min(0).max(32),
      force: z.boolean().optional(),
    }),
  },
  out: {
    200: z.object({ code: z.literal(200), ...fleetShape }),
    409: errorResponse(409, 'invalid_state'),
  },
} satisfies ZodContract;

export const trackRunnerContract = {
  in: {
    body: z.object({
      runner: z
        .object({
          pid: z.number().int().positive(),
          command: z.string().min(1),
        })
        .nullable(),
    }),
  },
  out: { 200: z.object({ code: z.literal(200) }) },
} satisfies ZodContract;

export const recordCellEventContract = {
  in: { body: cellEventBodySchema },
  out: { 200: z.object({ code: z.literal(200) }) },
} satisfies ZodContract;

export const shutdownContract = {
  out: { 200: z.object({ code: z.literal(200) }) },
} satisfies ZodContract;

export const statsQuerySchema = z.object({
  projectId: z.string().min(1).optional(),
  line: z.string().min(1).optional(),
  since: z.string().min(1).optional(),
});

export const statsBodySchema = z.object({
  filters: z.object({
    projectId: z.string().min(1).nullable().default(null),
    line: z.string().nullable(),
    since: z.string().nullable(),
    sinceIso: z.string().nullable(),
  }),
  totals: statsTotalsSchema,
  byLine: z.array(lineStatsSchema),
  byRunnerModel: z.array(runnerModelStatsSchema),
  topOrders: z.array(topOrderStatsSchema),
});

export const statsContract = {
  in: { query: statsQuerySchema },
  out: {
    200: statsBodySchema.extend({ code: z.literal(200) }),
    400: errorResponse(400, 'invalid'),
  },
} satisfies ZodContract;

export const SNAPSHOT_ACTIVITY_LIMIT_DEFAULT = 100;
export const SNAPSHOT_ACTIVITY_LIMIT_MAX = 500;

export const snapshotQuerySchema = z.object({
  projectId: z.string().min(1).optional(),
  sinceSeq: z
    .union([
      z.number().int().min(0),
      z.string().regex(/^\d+$/).transform(Number),
    ])
    .pipe(z.number().int().min(0).refine(Number.isSafeInteger))
    .optional(),
  statsSince: z.string().min(1).optional(),
  activityLimit: z
    .union([
      z.number().int().min(1),
      z.string().regex(/^\d+$/).transform(Number),
    ])
    .pipe(z.number().int().min(1).max(SNAPSHOT_ACTIVITY_LIMIT_MAX))
    .optional(),
});

export const snapshotUnchangedSchema = z.object({
  code: z.literal(200),
  unchanged: z.literal(true),
  seq: countSchema,
  factoryId: z.string().min(1).optional(),
});

export const snapshotFullSchema = z.object({
  code: z.literal(200),
  unchanged: z.literal(false),
  seq: countSchema,
  factoryId: z.string().min(1).optional(),
  health: snapshotHealthSchema,
  orders: z.array(snapshotOrderSchema),
  incidents: z.array(incidentSchema),
  stats: statsBodySchema,
  activity: z.array(factoryEventSchema).optional(),
});

export const snapshotContract = {
  in: { query: snapshotQuerySchema },
  out: {
    200: z.discriminatedUnion('unchanged', [
      snapshotUnchangedSchema,
      snapshotFullSchema,
    ]),
    400: errorResponse(400, 'invalid'),
  },
} satisfies ZodContract;

export type StatsQuery = z.infer<typeof statsQuerySchema>;
export type StatsBody = z.infer<typeof statsBodySchema>;
export type StatsTotals = z.infer<typeof statsTotalsSchema>;
export type LineStats = z.infer<typeof lineStatsSchema>;
export type RunnerModelStats = z.infer<typeof runnerModelStatsSchema>;
export type TopOrderStats = z.infer<typeof topOrderStatsSchema>;
export type CellEventKind = z.infer<typeof cellEventKindSchema>;
export type CellEventBody = z.infer<typeof cellEventBodySchema>;
export type SnapshotQuery = z.infer<typeof snapshotQuerySchema>;
export type SnapshotUnchanged = z.infer<typeof snapshotUnchangedSchema>;
export type SnapshotFull = z.infer<typeof snapshotFullSchema>;
export type SnapshotReply = z.infer<(typeof snapshotContract.out)[200]>;
