import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import type { FactoryEvent } from '#application/core/context.ts';
import type {
  StatsQueryOptions,
  StoredEvent,
  StoredOrder,
  StorePort,
} from '#application/ports/store.port.ts';
import { openGenbaDb } from '#db/client.ts';
import { events, incidents, jobs, orderSteps, orders } from '#db/schema.ts';
import { computeStats } from '#domain/stats.ts';

const ACTIVE = ['claimed', 'running'] as const;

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

export const createSqliteStore = (sqlitePath: string): StorePort => {
  const db = openGenbaDb(sqlitePath);
  const inserted = sql`rowid`;
  let txQueue: Promise<unknown> = Promise.resolve();

  const runTransaction = async <T>(work: () => Promise<T>): Promise<T> => {
    const previous = txQueue;
    const gate = Promise.withResolvers<void>();
    txQueue = gate.promise;
    await previous.catch(() => undefined);
    db.$client.exec('BEGIN IMMEDIATE');
    try {
      const result = await work();
      db.$client.exec('COMMIT');
      return result;
    } catch (error) {
      db.$client.exec('ROLLBACK');
      throw error;
    } finally {
      gate.resolve();
    }
  };

  const listOrders = async (): Promise<StoredOrder[]> =>
    db.select().from(orders).orderBy(inserted).all();

  const listSteps = async () =>
    db.select().from(orderSteps).orderBy(inserted).all();

  const listJobs = async () => db.select().from(jobs).orderBy(inserted).all();

  const listIncidents = async () =>
    db.select().from(incidents).orderBy(inserted).all();

  return {
    transaction: runTransaction,
    listOrders,
    findOrder: async (key) =>
      db
        .select()
        .from(orders)
        .where(or(eq(orders.id, key), eq(orders.slug, key)))
        .get(),
    insertOrder: async (order, steps) => {
      db.insert(orders).values(order).run();
      for (const step of steps) db.insert(orderSteps).values(step).run();
    },
    updateOrder: async (id, patch) => {
      db.update(orders).set(patch).where(eq(orders.id, id)).run();
    },
    claimNextJob: async (machineId = null) =>
      runTransaction(async () => {
        const next = db
          .select()
          .from(orders)
          .where(and(eq(orders.status, 'queued'), orderMatchFor(machineId)))
          .orderBy(inserted)
          .limit(1)
          .get();
        if (next === undefined) return undefined;
        const at = new Date().toISOString();
        const updated = db
          .update(orders)
          .set({
            status: 'running',
            updatedAt: at,
            startedAt: next.startedAt ?? at,
          })
          .where(and(eq(orders.id, next.id), eq(orders.status, 'queued')))
          .returning()
          .get();
        return updated;
      }),
    stepsOf: async (orderId) =>
      db
        .select()
        .from(orderSteps)
        .where(eq(orderSteps.orderId, orderId))
        .orderBy(inserted)
        .all(),
    listSteps,
    insertStep: async (step) => {
      db.insert(orderSteps).values(step).run();
    },
    updateStep: async (id, patch) => {
      db.update(orderSteps).set(patch).where(eq(orderSteps.id, id)).run();
    },
    jobsOf: async (orderId) =>
      db
        .select()
        .from(jobs)
        .where(eq(jobs.orderId, orderId))
        .orderBy(inserted)
        .all(),
    listJobs,
    activeJobs: async () =>
      db
        .select()
        .from(jobs)
        .where(inArray(jobs.status, [...ACTIVE]))
        .all(),
    findJob: async (id) => db.select().from(jobs).where(eq(jobs.id, id)).get(),
    insertJob: async (job) => {
      db.insert(jobs).values(job).run();
    },
    updateJob: async (id, patch) => {
      db.update(jobs).set(patch).where(eq(jobs.id, id)).run();
    },
    listIncidents,
    findIncident: async (id) =>
      db.select().from(incidents).where(eq(incidents.id, id)).get(),
    openIncidentOf: async (orderId) =>
      db
        .select()
        .from(incidents)
        .where(
          and(eq(incidents.orderId, orderId), isNull(incidents.resolvedAt)),
        )
        .orderBy(desc(inserted))
        .get(),
    insertIncident: async (incident) => {
      db.insert(incidents).values(incident).run();
    },
    updateIncident: async (id, patch) => {
      db.update(incidents).set(patch).where(eq(incidents.id, id)).run();
    },
    appendEvent: async (event) => {
      const row = db
        .insert(events)
        .values({
          id: event.id,
          type: event.type,
          payload: event.payload,
          occurredAt: event.occurredAt,
        })
        .returning()
        .get();
      return toStoredEvent(row);
    },
    latestEventSeq: async () =>
      db
        .select({ seq: events.seq })
        .from(events)
        .orderBy(desc(events.seq))
        .limit(1)
        .get()?.seq ?? 0,
    eventsSince: async (sinceSeq, limit) => {
      const query = db
        .select()
        .from(events)
        .where(gt(events.seq, sinceSeq))
        .orderBy(asc(events.seq));
      const rows = limit === undefined ? query.all() : query.limit(limit).all();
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
      db.$client.close();
    },
  };
};
