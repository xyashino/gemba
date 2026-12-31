import {
  INCIDENT_REASONS,
  INCIDENT_RESOLUTIONS,
  JOB_STATUSES,
  MODEL_TIERS,
  ORDER_PRIORITIES,
  ORDER_STATUSES,
  ORDER_TYPES,
  PR_OUTCOMES,
  STEP_STATUSES,
  TRIAGE_OWNERS,
} from '@repo/contracts/enums';
import type { JobSession, JobTokenUsage } from '@repo/contracts/jobs.contract';
import type {
  Evidence,
  OrderArtifact,
  OrderInputJson,
  OrderRunOptions,
} from '@repo/contracts/orders.contract';
import { PROJECT_ADAPTERS } from '@repo/contracts/projects.contract';
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    adapter: text('adapter', { enum: PROJECT_ADAPTERS }).notNull(),
    rootPath: text('root_path').notNull(),
    maxCells: integer('max_cells').notNull().default(1),
    configJson: text('config_json', { mode: 'json' }).$type<
      Record<string, unknown>
    >(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('projects_name_unique').on(table.name),
    uniqueIndex('projects_root_path_unique').on(table.rootPath),
  ],
);

export const orders = sqliteTable(
  'orders',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    line: text('line').notNull(),
    type: text('type', { enum: ORDER_TYPES }),
    priority: text('priority', { enum: ORDER_PRIORITIES }).notNull(),
    status: text('status', { enum: ORDER_STATUSES }).notNull(),
    parentSlug: text('parent_slug'),
    planId: text('plan_id'),
    externalRef: text('external_ref'),
    inputJson: text('input_json', { mode: 'json' }).$type<OrderInputJson>(),
    artifactJson: text('artifact_json', {
      mode: 'json',
    }).$type<OrderArtifact>(),
    issueNumber: integer('issue_number'),
    issueUrl: text('issue_url'),
    prUrl: text('pr_url'),
    prNumber: integer('pr_number'),
    prOutcome: text('pr_outcome', { enum: PR_OUTCOMES }),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    startedAt: text('started_at'),
    deliveredAt: text('delivered_at'),
    mergedAt: text('merged_at'),
    resetWorkspace: integer('reset_workspace', { mode: 'boolean' })
      .notNull()
      .default(false),
    runOptions: text('run_options', { mode: 'json' }).$type<OrderRunOptions>(),
  },
  (table) => [
    uniqueIndex('orders_project_slug_unique').on(table.projectId, table.slug),
    index('orders_project_index').on(table.projectId),
    index('orders_status_index').on(table.status),
  ],
);

export const orderSteps = sqliteTable(
  'order_steps',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    stationId: text('station_id').notNull(),
    status: text('status', { enum: STEP_STATUSES }).notNull(),
    attemptsUsed: integer('attempts_used').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull(),
    feedback: text('feedback'),
    evidence: text('evidence', { mode: 'json' }).$type<Evidence[]>(),
    startedAt: text('started_at'),
    finishedAt: text('finished_at'),
  },
  (table) => [
    index('order_steps_order_index').on(table.orderId),
    index('order_steps_project_index').on(table.projectId),
  ],
);

export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    stepId: text('step_id')
      .notNull()
      .references(() => orderSteps.id, { onDelete: 'cascade' }),
    cellId: text('cell_id').notNull(),
    stationId: text('station_id').notNull(),
    attempt: integer('attempt').notNull(),
    status: text('status', { enum: JOB_STATUSES }).notNull(),
    runner: text('runner'),
    model: text('model'),
    tier: text('tier', { enum: MODEL_TIERS }),
    durationMs: integer('duration_ms'),
    session: text('session', { mode: 'json' }).$type<JobSession>(),
    costUsd: real('cost_usd'),
    usage: text('usage', { mode: 'json' }).$type<JobTokenUsage>(),
    summary: text('summary'),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at'),
  },
  (table) => [
    index('jobs_order_index').on(table.orderId),
    index('jobs_project_index').on(table.projectId),
    index('jobs_started_index').on(table.startedAt),
  ],
);

export const incidents = sqliteTable(
  'incidents',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    stepId: text('step_id').references(() => orderSteps.id, {
      onDelete: 'set null',
    }),
    reason: text('reason', { enum: INCIDENT_REASONS }).notNull(),
    triageOwner: text('triage_owner', { enum: TRIAGE_OWNERS }).notNull(),
    summary: text('summary').notNull(),
    diagnosis: text('diagnosis'),
    issueUrl: text('issue_url'),
    draftPrUrl: text('draft_pr_url'),
    resolution: text('resolution', { enum: INCIDENT_RESOLUTIONS }),
    createdAt: text('created_at').notNull(),
    resolvedAt: text('resolved_at'),
  },
  (table) => [
    index('incidents_order_index').on(table.orderId),
    index('incidents_project_index').on(table.projectId),
  ],
);

export const events = sqliteTable(
  'events',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    id: text('id').notNull(),
    type: text('type').notNull(),
    payload: text('payload', { mode: 'json' })
      .$type<Record<string, unknown>>()
      .notNull(),
    occurredAt: text('occurred_at').notNull(),
  },
  (table) => [uniqueIndex('events_id_unique').on(table.id)],
);

export const schema = { projects, orders, orderSteps, jobs, incidents, events };
