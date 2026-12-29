import type {
  Job,
  JobOutcome,
  JobSession,
  JobTokenUsage,
} from '@repo/contracts/jobs.contract';
import { MECHANIC_STATION, isSideStation } from '@repo/line/stations';
import { decideAfterJob } from '#domain/schedule.ts';
import type { StoredJob } from '#application/ports/store.port.ts';
import type { FactoryContext } from '#application/core/context.ts';
import { nowOf } from '#application/core/context.ts';
import { applyDecision } from './apply-decision.ts';

export type Completion = {
  durationMs: number;
  runner?: string;
  model?: string;
  tier?: Job['tier'];
  session?: JobSession;
  costUsd?: number;
  usage?: JobTokenUsage;
  outcome: JobOutcome;
};

const detailOf = (outcome: JobOutcome): string | undefined => {
  switch (outcome.kind) {
    case 'passed':
      return outcome.warning === undefined
        ? outcome.summary
        : `${outcome.summary ?? 'passed'}; warning: ${outcome.warning}`;
    case 'failed':
      return outcome.feedback;
    case 'blocked':
      return outcome.reason;
    case 'env_error':
      return outcome.detail;
    case 'resolved':
      return `${outcome.resolution}: ${outcome.diagnosis}`;
    case 'escalated':
      return outcome.warning ?? outcome.draftPrUrl ?? undefined;
  }
};

const statusOf = (outcome: JobOutcome): 'completed' | 'failed' =>
  outcome.kind === 'failed' || outcome.kind === 'env_error'
    ? 'failed'
    : 'completed';

const tokensUsedOf = (usage: JobTokenUsage | undefined): number | null => {
  if (usage === undefined) return null;
  return (
    usage.inputTokens +
    usage.outputTokens +
    usage.cacheReadTokens +
    usage.cacheWriteTokens
  );
};

export const settleJob = async (
  context: FactoryContext,
  job: StoredJob,
  completion: Completion,
): Promise<StoredJob> => {
  const at = nowOf(context);
  const { outcome, durationMs, runner, model, tier, session, costUsd, usage } =
    completion;
  const detail = detailOf(outcome) ?? null;
  const status = statusOf(outcome);
  const tokensUsed = tokensUsedOf(usage);
  await context.store.updateJob(job.id, {
    status,
    durationMs,
    tokensUsed,
    runner: runner ?? null,
    model: model ?? null,
    tier: tier ?? null,
    session: session ?? null,
    costUsd: costUsd ?? null,
    usage: usage ?? null,
    summary: detail,
    finishedAt: at,
  });
  await context.store.updateStep(job.stepId, {
    finishedAt: at,
    ...(outcome.kind === 'passed' && outcome.evidence !== undefined
      ? { evidence: outcome.evidence }
      : {}),
  });
  if (!isSideStation(job.stationId)) {
    await context.store.updateOrder(job.orderId, { resetWorktree: false });
  }
  const order = (await context.store.findOrder(job.orderId))!;
  context.publish({
    type: 'job_finished',
    at,
    order: order.slug,
    station: job.stationId,
    status: outcome.kind,
    detail: detail ?? undefined,
  });
  const steps = await context.store.stepsOf(order.id);
  const open = await context.store.openIncidentOf(order.id);
  const orderJobs = await context.store.jobsOf(order.id);
  await applyDecision(
    context,
    order,
    decideAfterJob({
      line: context.lineOf(order.line, order.runOptions?.fallbackLine),
      steps,
      stationId: job.stationId,
      outcome,
      incidentStationId:
        steps.find((step) => step.id === open?.stepId)?.stationId ?? null,
      mechanicRuns: orderJobs.filter(
        (entry) => entry.stationId === MECHANIC_STATION && entry.id !== job.id,
      ).length,
    }),
  );
  const settled = (await context.store.findJob(job.id))!;
  await context.telemetry?.onJobFinished({
    jobId: settled.id,
    orderId: settled.orderId,
    orderSlug: order.slug,
    stationId: settled.stationId,
    cellId: settled.cellId,
    machineId: settled.machineId ?? null,
    status,
    outcomeKind: outcome.kind,
    durationMs,
    tokensUsed,
    costUsd: settled.costUsd,
    runner: settled.runner,
    model: settled.model,
    tier: settled.tier,
    finishedAt: at,
  });
  return settled;
};
