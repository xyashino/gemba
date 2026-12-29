import { and, eq } from 'drizzle-orm';
import { createSqliteStore } from '../sqlite/store.ts';
import { ensureTursoSchema, openTursoClient } from './store.ts';
import { jobs, orderSteps, orders } from '#db/schema.ts';

export type StorePushOptions = {
  sqlitePath: string;
  url: string;
  authToken?: string;
  machineId: string;
};

export type StorePushResult = {
  machineId: string;
  ordersPushed: number;
  ordersSkipped: number;
  jobsPushed: number;
  jobsSkipped: number;
};

const namespacedJobId = (machineId: string, localJobId: string): string =>
  `${machineId}:${localJobId}`;

export const pushLocalStoreToTurso = async ({
  sqlitePath,
  url,
  authToken,
  machineId,
}: StorePushOptions): Promise<StorePushResult> => {
  const local = createSqliteStore(sqlitePath);
  const { client, db: remote } = await openTursoClient({ url, authToken });
  await ensureTursoSchema(client);
  let ordersPushed = 0;
  let ordersSkipped = 0;
  let jobsPushed = 0;
  let jobsSkipped = 0;

  try {
    const localOrders = await local.listOrders();
    const localSteps = await local.listSteps();
    const localJobs = await local.listJobs();

    const orderIdMap = new Map<string, string>();
    for (const order of localOrders) {
      const inserted = await remote
        .insert(orders)
        .values(order)
        .onConflictDoNothing({ target: orders.slug })
        .returning({ id: orders.id });
      if (inserted.length > 0) {
        ordersPushed += 1;
        orderIdMap.set(order.id, inserted[0]!.id);
      } else {
        ordersSkipped += 1;
        const [existing] = await remote
          .select({ id: orders.id })
          .from(orders)
          .where(eq(orders.slug, order.slug))
          .limit(1);
        if (existing !== undefined) {
          orderIdMap.set(order.id, existing.id);
        }
      }
    }

    const stepIdMap = new Map<string, string>();
    for (const step of localSteps) {
      const remoteOrderId = orderIdMap.get(step.orderId);
      if (remoteOrderId === undefined) continue;
      const [byStation] = await remote
        .select({ id: orderSteps.id })
        .from(orderSteps)
        .where(
          and(
            eq(orderSteps.orderId, remoteOrderId),
            eq(orderSteps.stationId, step.stationId),
          ),
        )
        .limit(1);
      if (byStation !== undefined) {
        stepIdMap.set(step.id, byStation.id);
        continue;
      }
      const inserted = await remote
        .insert(orderSteps)
        .values({ ...step, orderId: remoteOrderId })
        .onConflictDoNothing({ target: orderSteps.id })
        .returning({ id: orderSteps.id });
      if (inserted.length > 0) {
        stepIdMap.set(step.id, inserted[0]!.id);
        continue;
      }
      const [existing] = await remote
        .select({ id: orderSteps.id })
        .from(orderSteps)
        .where(eq(orderSteps.id, step.id))
        .limit(1);
      if (existing !== undefined) {
        stepIdMap.set(step.id, existing.id);
      }
    }

    for (const job of localJobs) {
      const remoteOrderId = orderIdMap.get(job.orderId);
      const remoteStepId = stepIdMap.get(job.stepId);
      if (remoteOrderId === undefined || remoteStepId === undefined) {
        jobsSkipped += 1;
        continue;
      }
      const jobMachineId = job.machineId ?? machineId;
      const jobLocalId = job.localJobId ?? job.id;
      const inserted = await remote
        .insert(jobs)
        .values({
          id: namespacedJobId(jobMachineId, jobLocalId),
          orderId: remoteOrderId,
          stepId: remoteStepId,
          cellId: job.cellId,
          machineId: jobMachineId,
          localJobId: jobLocalId,
          stationId: job.stationId,
          attempt: job.attempt,
          status: job.status,
          runner: job.runner,
          model: job.model,
          tier: job.tier,
          durationMs: job.durationMs,
          tokensUsed: job.tokensUsed ?? null,
          session: job.session,
          costUsd: job.costUsd,
          usage: job.usage,
          summary: job.summary,
          startedAt: job.startedAt,
          finishedAt: job.finishedAt,
        })
        .onConflictDoNothing({
          target: [jobs.machineId, jobs.localJobId],
        })
        .returning({ id: jobs.id });
      if (inserted.length > 0) {
        jobsPushed += 1;
      } else {
        jobsSkipped += 1;
      }
    }
  } finally {
    client.close();
    await local.close();
  }

  return {
    machineId,
    ordersPushed,
    ordersSkipped,
    jobsPushed,
    jobsSkipped,
  };
};
