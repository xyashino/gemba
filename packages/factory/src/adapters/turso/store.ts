import { AsyncLocalStorage } from 'node:async_hooks';
import type { Client } from '@libsql/client';
import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql/web';
import type { FactoryEvent } from '#application/core/context.ts';
import type {
  StatsQueryOptions,
  StoredEvent,
  StoredOrder,
  StorePort,
} from '#application/ports/store.port.ts';
import {
  events,
  incidents,
  jobs,
  orderSteps,
  orders,
  schema,
} from '#db/schema.ts';
import { computeStats } from '#domain/stats.ts';

const ACTIVE = ['claimed', 'running'] as const;
const REMOTE_PROTOCOL = /^(libsql|https?|wss?):/;
const NODE_CLIENT_SPEC = '@libsql/client';
const NODE_DRIZZLE_SPEC = 'drizzle-orm/libsql';

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS orders (
    id text PRIMARY KEY NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    line text NOT NULL,
    type text,
    priority text NOT NULL,
    status text NOT NULL,
    parent_slug text,
    plan_id text,
    target_machine_id text,
    issue_number integer,
    issue_url text,
    pr_url text,
    pr_number integer,
    pr_outcome text,
    created_at text NOT NULL,
    updated_at text NOT NULL,
    started_at text,
    delivered_at text,
    merged_at text,
    reset_worktree integer DEFAULT false NOT NULL,
    run_options text
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS orders_slug_unique ON orders (slug)`,
  `CREATE INDEX IF NOT EXISTS orders_status_index ON orders (status)`,
  `CREATE TABLE IF NOT EXISTS order_steps (
    id text PRIMARY KEY NOT NULL,
    order_id text NOT NULL REFERENCES orders(id) ON DELETE cascade,
    station_id text NOT NULL,
    status text NOT NULL,
    attempts_used integer DEFAULT 0 NOT NULL,
    max_attempts integer NOT NULL,
    feedback text,
    evidence text,
    started_at text,
    finished_at text
  )`,
  `CREATE INDEX IF NOT EXISTS order_steps_order_index ON order_steps (order_id)`,
  `CREATE TABLE IF NOT EXISTS jobs (
    id text PRIMARY KEY NOT NULL,
    order_id text NOT NULL REFERENCES orders(id) ON DELETE cascade,
    step_id text NOT NULL REFERENCES order_steps(id) ON DELETE cascade,
    cell_id text NOT NULL,
    machine_id text,
    local_job_id text,
    station_id text NOT NULL,
    attempt integer NOT NULL,
    status text NOT NULL,
    runner text,
    model text,
    tier text,
    duration_ms integer,
    tokens_used integer,
    session text,
    cost_usd real,
    usage text,
    summary text,
    started_at text NOT NULL,
    finished_at text
  )`,
  `CREATE INDEX IF NOT EXISTS jobs_order_index ON jobs (order_id)`,
  `CREATE INDEX IF NOT EXISTS jobs_started_index ON jobs (started_at)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS jobs_machine_local_unique ON jobs (machine_id, local_job_id)`,
  `CREATE TABLE IF NOT EXISTS incidents (
    id text PRIMARY KEY NOT NULL,
    order_id text NOT NULL REFERENCES orders(id) ON DELETE cascade,
    step_id text REFERENCES order_steps(id) ON DELETE set null,
    reason text NOT NULL,
    triage_owner text NOT NULL,
    summary text NOT NULL,
    diagnosis text,
    issue_url text,
    draft_pr_url text,
    resolution text,
    created_at text NOT NULL,
    resolved_at text
  )`,
  `CREATE INDEX IF NOT EXISTS incidents_order_index ON incidents (order_id)`,
  `CREATE TABLE IF NOT EXISTS events (
    seq integer PRIMARY KEY AUTOINCREMENT NOT NULL,
    id text NOT NULL,
    type text NOT NULL,
    payload text NOT NULL,
    occurred_at text NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS events_id_unique ON events (id)`,
] as const;

export type TursoStoreOptions = {
  url: string;
  authToken?: string;
};

type TursoDatabase = ReturnType<typeof drizzle<typeof schema>>;
type TursoTransaction = Parameters<
  Parameters<TursoDatabase['transaction']>[0]
>[0];
type TursoExecutor = TursoDatabase | TursoTransaction;

const toStoredEvent = (row: typeof events.$inferSelect): StoredEvent => ({
  seq: row.seq,
  id: row.id,
  type: row.type as FactoryEvent['type'],
  payload: row.payload as FactoryEvent,
  occurredAt: row.occurredAt,
});

const orderMatchFor = (machineId: string | null) =>
  machineId === null
    ? isNull(orders.targetMachineId)
    : or(isNull(orders.targetMachineId), eq(orders.targetMachineId, machineId));

export const openTursoClient = async ({
  url,
  authToken,
}: TursoStoreOptions): Promise<{
  client: Client;
  db: ReturnType<typeof drizzle<typeof schema>>;
}> => {
  if (REMOTE_PROTOCOL.test(url)) {
    const { createClient } = await import('@libsql/client/web');
    const client = createClient({ url, authToken });
    return { client, db: drizzle(client, { schema }) };
  }
  const { createClient } = (await import(
    NODE_CLIENT_SPEC
  )) as typeof import('@libsql/client');
  const { drizzle: drizzleNode } = (await import(
    NODE_DRIZZLE_SPEC
  )) as typeof import('drizzle-orm/libsql');
  const client = createClient({ url, authToken });
  return { client, db: drizzleNode(client, { schema }) };
};

export const ensureTursoSchema = async (client: Client): Promise<void> => {
  await client.batch(
    SCHEMA_STATEMENTS.map((statement) => ({ sql: statement })),
    'write',
  );
};

export const createTursoStore = async ({
  url,
  authToken,
}: TursoStoreOptions): Promise<StorePort> => {
  const { client, db } = await openTursoClient({ url, authToken });
  await ensureTursoSchema(client);
  const inserted = sql`rowid`;
  const txStorage = new AsyncLocalStorage<TursoExecutor>();
  let txQueue: Promise<unknown> = Promise.resolve();

  const currentDb = (): TursoExecutor => txStorage.getStore() ?? db;

  const runTransaction = async <T>(work: () => Promise<T>): Promise<T> => {
    if (txStorage.getStore() !== undefined) return work();
    const previous = txQueue;
    const gate = Promise.withResolvers<void>();
    txQueue = gate.promise;
    await previous.catch(() => undefined);
    try {
      return await db.transaction(async (tx) => txStorage.run(tx, work));
    } finally {
      gate.resolve();
    }
  };

  const listOrders = async (): Promise<StoredOrder[]> =>
    currentDb().select().from(orders).orderBy(inserted);

  const listSteps = async () =>
    currentDb().select().from(orderSteps).orderBy(inserted);

  const listJobs = async () =>
    currentDb().select().from(jobs).orderBy(inserted);

  const listIncidents = async () =>
    currentDb().select().from(incidents).orderBy(inserted);

  return {
    transaction: runTransaction,
    listOrders,
    findOrder: async (key) => {
      const [row] = await currentDb()
        .select()
        .from(orders)
        .where(or(eq(orders.id, key), eq(orders.slug, key)))
        .limit(1);
      return row;
    },
    insertOrder: async (order, steps) => {
      await currentDb().insert(orders).values(order);
      for (const step of steps) {
        await currentDb().insert(orderSteps).values(step);
      }
    },
    updateOrder: async (id, patch) => {
      await currentDb().update(orders).set(patch).where(eq(orders.id, id));
    },
    claimNextJob: async (machineId = null) => {
      const at = new Date().toISOString();
      const [claimed] = await currentDb()
        .update(orders)
        .set({
          status: 'running',
          updatedAt: at,
          startedAt: sql`coalesce(${orders.startedAt}, ${at})`,
        })
        .where(
          and(
            eq(orders.status, 'queued'),
            eq(
              orders.id,
              sql`(SELECT id FROM orders WHERE status = 'queued' AND (${
                machineId === null
                  ? sql`target_machine_id IS NULL`
                  : sql`target_machine_id IS NULL OR target_machine_id = ${machineId}`
              }) ORDER BY rowid LIMIT 1)`,
            ),
            orderMatchFor(machineId),
          ),
        )
        .returning();
      return claimed;
    },
    stepsOf: async (orderId) =>
      currentDb()
        .select()
        .from(orderSteps)
        .where(eq(orderSteps.orderId, orderId))
        .orderBy(inserted),
    listSteps,
    insertStep: async (step) => {
      await currentDb().insert(orderSteps).values(step);
    },
    updateStep: async (id, patch) => {
      await currentDb()
        .update(orderSteps)
        .set(patch)
        .where(eq(orderSteps.id, id));
    },
    jobsOf: async (orderId) =>
      currentDb()
        .select()
        .from(jobs)
        .where(eq(jobs.orderId, orderId))
        .orderBy(inserted),
    listJobs,
    activeJobs: async () =>
      currentDb()
        .select()
        .from(jobs)
        .where(inArray(jobs.status, [...ACTIVE])),
    findJob: async (id) => {
      const [row] = await currentDb()
        .select()
        .from(jobs)
        .where(eq(jobs.id, id))
        .limit(1);
      return row;
    },
    insertJob: async (job) => {
      await currentDb().insert(jobs).values(job);
    },
    updateJob: async (id, patch) => {
      await currentDb().update(jobs).set(patch).where(eq(jobs.id, id));
    },
    listIncidents,
    findIncident: async (id) => {
      const [row] = await currentDb()
        .select()
        .from(incidents)
        .where(eq(incidents.id, id))
        .limit(1);
      return row;
    },
    openIncidentOf: async (orderId) => {
      const [row] = await currentDb()
        .select()
        .from(incidents)
        .where(
          and(eq(incidents.orderId, orderId), isNull(incidents.resolvedAt)),
        )
        .orderBy(desc(inserted))
        .limit(1);
      return row;
    },
    insertIncident: async (incident) => {
      await currentDb().insert(incidents).values(incident);
    },
    updateIncident: async (id, patch) => {
      await currentDb()
        .update(incidents)
        .set(patch)
        .where(eq(incidents.id, id));
    },
    appendEvent: async (event) => {
      const [row] = await currentDb()
        .insert(events)
        .values({
          id: event.id,
          type: event.type,
          payload: event.payload,
          occurredAt: event.occurredAt,
        })
        .returning();
      return toStoredEvent(row!);
    },
    latestEventSeq: async () => {
      const [row] = await currentDb()
        .select({ seq: events.seq })
        .from(events)
        .orderBy(desc(events.seq))
        .limit(1);
      return row?.seq ?? 0;
    },
    eventsSince: async (sinceSeq, limit) => {
      const query = currentDb()
        .select()
        .from(events)
        .where(gt(events.seq, sinceSeq))
        .orderBy(asc(events.seq));
      const rows = limit === undefined ? await query : await query.limit(limit);
      return rows.map(toStoredEvent);
    },
    getStats: async (options: StatsQueryOptions = {}) =>
      computeStats({
        orders: await listOrders(),
        jobs: await listJobs(),
        incidents: await listIncidents(),
        steps: await listSteps(),
        line: options.line,
        since: options.since,
        sinceIso: options.sinceIso,
      }),
    close: async () => {
      client.close();
    },
  };
};
