import type { StoredJob } from '#application/ports/store.port.ts';
import type { FactoryContext } from '#application/core/context.ts';
import { nowOf } from '#application/core/context.ts';
import { settleJob } from './settle-job.ts';

const CRASH_DETAIL = 'the Cell exited before reporting a result';

/**
 * Frees a job whose Cell process is confirmed dead. A deliberate stop refunds the attempt;
 * a crash keeps it, so a job that always kills its Cell ends as an incident.
 */
export const requeueJob = async (
  context: FactoryContext,
  job: StoredJob,
  refund: boolean,
): Promise<void> => {
  await context.store.transaction(async () => {
    const current = await context.store.findJob(job.id);
    if (current?.status !== 'running') return;
    const step = (await context.store.stepsOf(current.orderId)).find(
      (entry) => entry.id === current.stepId,
    )!;
    if (!refund && step.attemptsUsed >= step.maxAttempts) {
      await settleJob(context, current, {
        durationMs: 0,
        outcome: { kind: 'env_error', detail: CRASH_DETAIL },
      });
      return;
    }
    const at = nowOf(context);
    await context.store.updateJob(current.id, {
      status: 'cancelled',
      summary: CRASH_DETAIL,
      finishedAt: at,
    });
    await context.store.updateStep(step.id, {
      status: 'pending',
      attemptsUsed: refund
        ? Math.max(step.attemptsUsed - 1, 0)
        : step.attemptsUsed,
      evidence: null,
      startedAt: null,
    });
    const order = (await context.store.findOrder(current.orderId))!;
    context.publish({
      type: 'job_requeued',
      at,
      order: order.slug,
      station: current.stationId,
    });
  });
};
