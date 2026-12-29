import type { Decision } from '#domain/schedule.ts';
import type { StoredOrder } from '#application/ports/store.port.ts';
import type { FactoryContext } from '#application/core/context.ts';
import { nowOf } from '#application/core/context.ts';

const applySteps = async (
  context: FactoryContext,
  orderId: string,
  changes: Decision['steps'],
): Promise<void> => {
  for (const { stationId, ...patch } of changes) {
    const step = (await context.store.stepsOf(orderId)).find(
      (entry) => entry.stationId === stationId,
    );
    const pending = patch.status === 'pending' ? { evidence: null } : {};
    if (step !== undefined) {
      await context.store.updateStep(step.id, { ...patch, ...pending });
      continue;
    }
    await context.store.insertStep({
      id: context.newId('step'),
      orderId,
      stationId,
      status: patch.status ?? 'pending',
      attemptsUsed: patch.attemptsUsed ?? 0,
      maxAttempts: patch.maxAttempts ?? 1,
      feedback: patch.feedback ?? null,
      evidence: null,
      startedAt: null,
      finishedAt: null,
    });
  }
};

const applyIncident = async (
  context: FactoryContext,
  order: StoredOrder,
  decision: Decision,
): Promise<void> => {
  const at = nowOf(context);
  const open = await context.store.openIncidentOf(order.id);
  const draft = decision.openIncident;
  if (draft !== undefined) {
    const stepId =
      (await context.store.stepsOf(order.id)).find(
        (step) => step.stationId === draft.stationId,
      )?.id ?? null;
    if (open !== undefined) {
      await context.store.updateIncident(open.id, { resolvedAt: at });
    }
    await context.store.insertIncident({
      id: context.newId('inc'),
      orderId: order.id,
      stepId,
      reason: draft.reason,
      triageOwner: draft.triageOwner,
      summary: draft.summary,
      diagnosis: null,
      issueUrl: null,
      draftPrUrl: null,
      resolution: null,
      createdAt: at,
      resolvedAt: null,
    });
    context.publish({
      type: 'incident',
      at,
      order: order.slug,
      station: draft.stationId,
      status: draft.reason,
      detail: draft.summary,
    });
    return;
  }
  const change = decision.incident;
  if (change === undefined || open === undefined) return;
  const { resolved, warning, ...patch } = change;
  await context.store.updateIncident(open.id, {
    ...patch,
    ...(warning === undefined
      ? {}
      : { summary: `${open.summary}\n\nWarning: ${warning}` }),
    ...(resolved === true ? { resolvedAt: at } : {}),
  });
  context.publish({
    type: 'incident',
    at,
    order: order.slug,
    status: change.resolution ?? change.triageOwner,
    detail: warning ?? change.draftPrUrl ?? undefined,
  });
};

export const applyDecision = async (
  context: FactoryContext,
  order: StoredOrder,
  decision: Decision,
): Promise<void> => {
  const at = nowOf(context);
  await applySteps(context, order.id, decision.steps);
  await applyIncident(context, order, decision);
  const status = decision.orderStatus ?? order.status;
  await context.store.updateOrder(order.id, {
    status,
    updatedAt: at,
    ...(decision.resetWorktree === true ? { resetWorktree: true } : {}),
    ...(decision.delivered === undefined
      ? {}
      : {
          prUrl: decision.delivered.prUrl,
          prNumber: decision.delivered.prNumber,
          prOutcome: decision.delivered.prNumber === null ? null : 'open',
          deliveredAt: at,
        }),
  });
  if (status !== order.status) {
    context.publish({
      type: 'order',
      at,
      order: order.slug,
      status,
      detail: decision.delivered?.prUrl ?? undefined,
    });
  }
};
