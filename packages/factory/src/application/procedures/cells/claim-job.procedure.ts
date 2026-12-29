import { claimJobContract } from '@repo/contracts/jobs.contract';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import { orderBranchOf } from '@repo/line/branch';
import { MECHANIC_STATION, isSideStation } from '@repo/line/stations';
import { nextStationId, rankCandidates } from '#domain/schedule.ts';
import type { StoredOrder } from '#application/ports/store.port.ts';
import type { FactoryContext } from '#application/core/context.ts';
import { nowOf } from '#application/core/context.ts';
import { Forbidden } from '#application/core/error-handling.ts';
import { cellProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

const matchesMachine = (
  order: StoredOrder,
  machineId: string | null,
): boolean => {
  const target = order.targetMachineId ?? null;
  if (target === null) return true;
  return machineId !== null && target === machineId;
};

const runnableOf = async (
  context: FactoryContext,
): Promise<{ order: StoredOrder; stationId: string } | undefined> => {
  const orders = await context.store.listOrders();
  const bySlug = new Map(orders.map((order) => [order.slug, order]));
  const busy = new Set(
    (await context.store.activeJobs()).map((job) => job.orderId),
  );
  const machineId = context.machineId ?? null;
  const ranked = rankCandidates(
    orders
      .filter(
        (order) => !busy.has(order.id) && matchesMachine(order, machineId),
      )
      .map((order) => ({
        ...order,
        parentStatus:
          order.parentSlug === null
            ? null
            : (bySlug.get(order.parentSlug)?.status ?? null),
      })),
  );
  for (const candidate of ranked) {
    const stationId = nextStationId(
      context.lineOf(candidate.line, candidate.runOptions?.fallbackLine),
      await context.store.stepsOf(candidate.id),
    );
    if (stationId !== null) {
      return { order: bySlug.get(candidate.slug)!, stationId };
    }
  }
  return undefined;
};

const parentBranchOf = async (
  context: FactoryContext,
  order: StoredOrder,
): Promise<string | null> => {
  if (order.parentSlug === null) return null;
  const parent = await context.store.findOrder(order.parentSlug);
  return parent?.status === 'delivered'
    ? orderBranchOf(parent.slug, parent.type)
    : null;
};

const incidentOf = async (
  context: FactoryContext,
  orderId: string,
): Promise<JobAssignment['incident']> => {
  const open = await context.store.openIncidentOf(orderId);
  if (open === undefined) return null;
  const stationId =
    (await context.store.stepsOf(orderId)).find(
      (step) => step.id === open.stepId,
    )?.stationId ?? null;
  const { id, reason, summary, diagnosis } = open;
  return { id, reason, stationId, summary, diagnosis };
};

const claimJob = (
  context: FactoryContext,
  cellId: string,
): Promise<JobAssignment | null> =>
  context.store.transaction(async () => {
    const runnable = await runnableOf(context);
    if (runnable === undefined) return null;
    const { order, stationId } = runnable;
    const step = (await context.store.stepsOf(order.id)).find(
      (entry) => entry.stationId === stationId,
    )!;
    const at = nowOf(context);
    const attempt = step.attemptsUsed + 1;
    await context.store.updateStep(step.id, {
      status: 'running',
      attemptsUsed: attempt,
      startedAt: at,
      finishedAt: null,
    });
    const job = {
      id: context.newId('job'),
      orderId: order.id,
      stepId: step.id,
      cellId,
      machineId: context.machineId ?? null,
      stationId,
      attempt,
      status: 'running' as const,
      runner: null,
      model: null,
      tier: null,
      durationMs: null,
      tokensUsed: null,
      session: null,
      costUsd: null,
      usage: null,
      summary: null,
      startedAt: at,
      finishedAt: null,
    };
    await context.store.insertJob(job);
    const fresh = order.resetWorktree && !isSideStation(stationId);
    await context.store.updateOrder(order.id, {
      status: 'running',
      updatedAt: at,
      startedAt: order.startedAt ?? at,
    });
    context.publish({
      type: 'job_started',
      at,
      order: order.slug,
      station: stationId,
      detail: `attempt ${attempt} on ${cellId}`,
    });
    const incident =
      stationId === MECHANIC_STATION || isSideStation(stationId)
        ? await incidentOf(context, order.id)
        : null;
    return {
      job,
      order: (await context.store.findOrder(order.id))!,
      steps: await context.store.stepsOf(order.id),
      jobs: await context.store.jobsOf(order.id),
      parentBranch: await parentBranchOf(context, order),
      freshWorktree: fresh,
      feedback: step.feedback,
      incident,
    };
  });

export const claimJobProcedure = cellProcedure({
  schema: withZodSchema(claimJobContract),
})({
  handler: async ({ body: { cellId } }, ctx) => {
    if (ctx.principal.cellId !== cellId) {
      throw new Forbidden('token of another Cell');
    }
    return {
      code: 200 as const,
      assignment: ctx.supervisor.isStopping(cellId)
        ? null
        : await claimJob(ctx, cellId),
    };
  },
});
