import { claimJobContract } from '@repo/contracts/jobs.contract';
import type { JobAssignment } from '@repo/contracts/jobs.contract';
import { orderBranchOf } from '@repo/line/branch';
import { MECHANIC_STATION, isSideStation } from '@repo/line/stations';
import { nextStationId, selectNextDispatch } from '#domain/schedule.ts';
import type { ProjectScheduleState } from '#domain/schedule.ts';
import type { StoredOrder } from '#application/ports/store.port.ts';
import type { FactoryContext } from '#application/core/context.ts';
import { Forbidden } from '#application/core/error-handling.ts';
import { cellProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';
import { nowOf } from '#application/core/context.ts';

const projectStatesOf = (
  context: FactoryContext,
): { states: ProjectScheduleState[]; activeTotal: number } => {
  const activeJobs = context.store.activeJobs();
  const activeByProject = new Map<string, number>();
  for (const job of activeJobs) {
    activeByProject.set(
      job.projectId,
      (activeByProject.get(job.projectId) ?? 0) + 1,
    );
  }
  const lastByProject = new Map<string, string>();
  for (const job of context.store.listJobs()) {
    const prev = lastByProject.get(job.projectId);
    if (prev === undefined || job.startedAt > prev) {
      lastByProject.set(job.projectId, job.startedAt);
    }
  }
  const states = context.store.listProjects().map((project) => ({
    id: project.id,
    maxCells: project.maxCells,
    activeJobs: activeByProject.get(project.id) ?? 0,
    lastDispatchedAt: lastByProject.get(project.id) ?? null,
  }));
  return { states, activeTotal: activeJobs.length };
};

const runnableOf = (
  context: FactoryContext,
  hostMaxCells: number | null,
): { order: StoredOrder; stationId: string } | undefined => {
  const orders = context.store.listOrders();
  const byProjectSlug = new Map(
    orders.map((order) => [`${order.projectId}:${order.slug}`, order]),
  );
  const byId = new Map(orders.map((order) => [order.id, order]));
  const busy = new Set(context.store.activeJobs().map((job) => job.orderId));
  const { states, activeTotal } = projectStatesOf(context);
  const picked = selectNextDispatch({
    candidates: orders
      .filter((order) => !busy.has(order.id))
      .map((order) => ({
        ...order,
        parentStatus:
          order.parentSlug === null
            ? null
            : (byProjectSlug.get(`${order.projectId}:${order.parentSlug}`)
                ?.status ?? null),
      })),
    projects: states,
    hostMaxCells,
    activeTotal,
    nextStationOf: (candidate) => {
      const project = context.store.getProject(candidate.projectId);
      return nextStationId(
        context.lineOf(
          candidate.line,
          candidate.runOptions?.fallbackLine,
          project?.rootPath,
        ),
        context.store.stepsOf(candidate.id),
      );
    },
  });
  if (picked === null) return undefined;
  return { order: byId.get(picked.orderId)!, stationId: picked.stationId };
};

// A child stacks on its parent's branch until the parent is merged.
const parentBranchOf = (
  context: FactoryContext,
  order: StoredOrder,
): string | null => {
  if (order.parentSlug === null) return null;
  const parent = context.store.findOrder(order.parentSlug, order.projectId);
  return parent?.status === 'delivered'
    ? orderBranchOf(parent.slug, parent.type)
    : null;
};

const incidentOf = (
  context: FactoryContext,
  orderId: string,
): JobAssignment['incident'] => {
  const open = context.store.openIncidentOf(orderId);
  if (open === undefined) return null;
  const stationId =
    context.store.stepsOf(orderId).find((step) => step.id === open.stepId)
      ?.stationId ?? null;
  const { id, reason, summary, diagnosis } = open;
  return { id, reason, stationId, summary, diagnosis };
};

const claimJob = (
  context: FactoryContext,
  cellId: string,
  hostMaxCells: number | null,
): JobAssignment | null =>
  context.store.transaction(() => {
    const runnable = runnableOf(context, hostMaxCells);
    if (runnable === undefined) return null;
    const { order, stationId } = runnable;
    const project = context.store.getProject(order.projectId)!;
    const step = context.store
      .stepsOf(order.id)
      .find((entry) => entry.stationId === stationId)!;
    const at = nowOf(context);
    const attempt = step.attemptsUsed + 1;
    context.store.updateStep(step.id, {
      status: 'running',
      attemptsUsed: attempt,
      startedAt: at,
      finishedAt: null,
    });
    const job = {
      id: context.newId('job'),
      projectId: order.projectId,
      orderId: order.id,
      stepId: step.id,
      cellId,
      stationId,
      attempt,
      status: 'running' as const,
      runner: null,
      model: null,
      tier: null,
      durationMs: null,
      session: null,
      costUsd: null,
      usage: null,
      summary: null,
      startedAt: at,
      finishedAt: null,
    };
    context.store.insertJob(job);
    // Side jobs read the worktree of the failed attempt, so they never recreate it.
    const fresh = order.resetWorkspace && !isSideStation(stationId);
    context.store.updateOrder(order.id, {
      status: 'running',
      updatedAt: at,
      startedAt: order.startedAt ?? at,
    });
    context.publish({
      type: 'job_started',
      at,
      projectId: order.projectId,
      order: order.slug,
      station: stationId,
      detail: `attempt ${attempt} on ${cellId}`,
    });
    const incident =
      stationId === MECHANIC_STATION || isSideStation(stationId)
        ? incidentOf(context, order.id)
        : null;
    return {
      job,
      project: {
        id: project.id,
        name: project.name,
        adapter: project.adapter,
        rootPath: project.rootPath,
        configJson: project.configJson,
      },
      order: context.store.findOrder(order.id)!,
      steps: context.store.stepsOf(order.id),
      jobs: context.store.jobsOf(order.id),
      parentBranch: parentBranchOf(context, order),
      freshWorktree: fresh,
      feedback: step.feedback,
      incident,
    };
  });

export const claimJobProcedure = cellProcedure({
  schema: withZodSchema(claimJobContract),
})({
  handler: ({ body: { cellId } }, ctx) => {
    if (ctx.principal.cellId !== cellId) {
      throw new Forbidden('token of another Cell');
    }
    const desired = ctx.supervisor.status().desired;
    const hostMaxCells = desired > 0 ? desired : null;
    return {
      code: 200 as const,
      assignment: ctx.supervisor.isStopping(cellId)
        ? null
        : claimJob(ctx, cellId, hostMaxCells),
    };
  },
});
