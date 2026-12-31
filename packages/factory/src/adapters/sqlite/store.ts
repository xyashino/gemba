import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import type { FactoryEvent } from '#application/core/context.ts';
import type { StoredEvent, StorePort } from '#application/ports/store.port.ts';
import type { Project } from '@repo/contracts/projects.contract';
import { openGenbaDb } from '#db/client.ts';
import {
  events,
  incidents,
  jobs,
  orderSteps,
  orders,
  projects,
} from '#db/schema.ts';

const ACTIVE = ['claimed', 'running'] as const;

const toProject = (row: typeof projects.$inferSelect): Project => ({
  id: row.id,
  name: row.name,
  adapter: row.adapter,
  rootPath: row.rootPath,
  maxCells: row.maxCells,
  configJson: row.configJson ?? null,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const toStoredEvent = (row: typeof events.$inferSelect): StoredEvent => ({
  seq: row.seq,
  id: row.id,
  type: row.type as FactoryEvent['type'],
  payload: row.payload as FactoryEvent,
  occurredAt: row.occurredAt,
});

export const createSqliteStore = (sqlitePath: string): StorePort => {
  const db = openGenbaDb(sqlitePath);
  const inserted = sql`rowid`;
  return {
    transaction: (work) =>
      db.transaction(() => work(), { behavior: 'immediate' }),
    createProject: (project) => {
      db.insert(projects).values(project).run();
    },
    getProject: (id) => {
      const row = db.select().from(projects).where(eq(projects.id, id)).get();
      return row === undefined ? undefined : toProject(row);
    },
    findProjectByRoot: (rootPath) => {
      const row = db
        .select()
        .from(projects)
        .where(eq(projects.rootPath, rootPath))
        .get();
      return row === undefined ? undefined : toProject(row);
    },
    findProjectByName: (name) => {
      const row = db
        .select()
        .from(projects)
        .where(eq(projects.name, name))
        .get();
      return row === undefined ? undefined : toProject(row);
    },
    listProjects: () =>
      db.select().from(projects).orderBy(inserted).all().map(toProject),
    deleteProject: (id) =>
      db
        .delete(projects)
        .where(eq(projects.id, id))
        .returning({ id: projects.id })
        .all().length > 0,
    listOrders: (projectId) => {
      const base = db.select().from(orders);
      const filtered =
        projectId === undefined
          ? base
          : base.where(eq(orders.projectId, projectId));
      return filtered.orderBy(inserted).all();
    },
    findOrder: (key, projectId) => {
      const match = or(eq(orders.id, key), eq(orders.slug, key));
      return db
        .select()
        .from(orders)
        .where(
          projectId === undefined
            ? match
            : and(eq(orders.projectId, projectId), match),
        )
        .get();
    },
    insertOrder: (order, steps) => {
      db.insert(orders).values(order).run();
      for (const step of steps) db.insert(orderSteps).values(step).run();
    },
    updateOrder: (id, patch) => {
      db.update(orders).set(patch).where(eq(orders.id, id)).run();
    },
    stepsOf: (orderId) =>
      db
        .select()
        .from(orderSteps)
        .where(eq(orderSteps.orderId, orderId))
        .orderBy(inserted)
        .all(),
    listSteps: (projectId) => {
      const base = db.select().from(orderSteps);
      const filtered =
        projectId === undefined
          ? base
          : base.where(eq(orderSteps.projectId, projectId));
      return filtered.orderBy(inserted).all();
    },
    insertStep: (step) => {
      db.insert(orderSteps).values(step).run();
    },
    updateStep: (id, patch) => {
      db.update(orderSteps).set(patch).where(eq(orderSteps.id, id)).run();
    },
    jobsOf: (orderId) =>
      db
        .select()
        .from(jobs)
        .where(eq(jobs.orderId, orderId))
        .orderBy(inserted)
        .all(),
    listJobs: (projectId) => {
      const base = db.select().from(jobs);
      const filtered =
        projectId === undefined
          ? base
          : base.where(eq(jobs.projectId, projectId));
      return filtered.orderBy(inserted).all();
    },
    activeJobs: (projectId) => {
      const active = inArray(jobs.status, [...ACTIVE]);
      return db
        .select()
        .from(jobs)
        .where(
          projectId === undefined
            ? active
            : and(eq(jobs.projectId, projectId), active),
        )
        .all();
    },
    findJob: (id) => db.select().from(jobs).where(eq(jobs.id, id)).get(),
    insertJob: (job) => {
      db.insert(jobs).values(job).run();
    },
    updateJob: (id, patch) => {
      db.update(jobs).set(patch).where(eq(jobs.id, id)).run();
    },
    listIncidents: (projectId) => {
      const base = db.select().from(incidents);
      const filtered =
        projectId === undefined
          ? base
          : base.where(eq(incidents.projectId, projectId));
      return filtered.orderBy(inserted).all();
    },
    findIncident: (id) =>
      db.select().from(incidents).where(eq(incidents.id, id)).get(),
    openIncidentOf: (orderId) =>
      db
        .select()
        .from(incidents)
        .where(
          and(eq(incidents.orderId, orderId), isNull(incidents.resolvedAt)),
        )
        .orderBy(desc(inserted))
        .get(),
    insertIncident: (incident) => {
      db.insert(incidents).values(incident).run();
    },
    updateIncident: (id, patch) => {
      db.update(incidents).set(patch).where(eq(incidents.id, id)).run();
    },
    appendEvent: (event) => {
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
    latestEventSeq: () =>
      db
        .select({ seq: events.seq })
        .from(events)
        .orderBy(desc(events.seq))
        .limit(1)
        .get()?.seq ?? 0,
    eventsSince: (sinceSeq, limit) => {
      const query = db
        .select()
        .from(events)
        .where(gt(events.seq, sinceSeq))
        .orderBy(asc(events.seq));
      const rows = limit === undefined ? query.all() : query.limit(limit).all();
      return rows.map(toStoredEvent);
    },
    recentEvents: (limit, projectId) => {
      const cap = Math.max(0, Math.floor(limit));
      if (cap === 0) return [];
      const base = db.select().from(events);
      const filtered =
        projectId === undefined
          ? base
          : base.where(
              or(
                isNull(sql`json_extract(${events.payload}, '$.projectId')`),
                eq(
                  sql`json_extract(${events.payload}, '$.projectId')`,
                  projectId,
                ),
              ),
            );
      return filtered
        .orderBy(desc(events.seq))
        .limit(cap)
        .all()
        .map(toStoredEvent);
    },
    close: () => {
      db.$client.close();
    },
  };
};
