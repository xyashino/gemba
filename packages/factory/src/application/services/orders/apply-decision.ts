import type { OrderArtifact } from '@repo/contracts/orders.contract';
import type { Decision } from '#domain/schedule.ts';
import type { StoredOrder } from '#application/ports/store.port.ts';
import type { FactoryContext } from '#application/core/context.ts';
import { nowOf } from '#application/core/context.ts';

const applySteps = (
  context: FactoryContext,
  order: StoredOrder,
  changes: Decision['steps'],
): void => {
  const orderId = order.id;
  for (const { stationId, ...patch } of changes) {
    const step = context.store
      .stepsOf(orderId)
      .find((entry) => entry.stationId === stationId);
    // Evidence describes a passed run; a step that runs again has none yet.
    const pending = patch.status === 'pending' ? { evidence: null } : {};
    if (step !== undefined) {
      context.store.updateStep(step.id, { ...patch, ...pending });
      continue;
    }
    context.store.insertStep({
      id: context.newId('step'),
      projectId: order.projectId,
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

const applyIncident = (
  context: FactoryContext,
  order: StoredOrder,
  decision: Decision,
): void => {
  const at = nowOf(context);
  const open = context.store.openIncidentOf(order.id);
  const draft = decision.openIncident;
  if (draft !== undefined) {
    const stepId =
      context.store
        .stepsOf(order.id)
        .find((step) => step.stationId === draft.stationId)?.id ?? null;
    // A newer failure supersedes whatever was still open.
    if (open !== undefined) {
      context.store.updateIncident(open.id, { resolvedAt: at });
    }
    context.store.insertIncident({
      id: context.newId('inc'),
      projectId: order.projectId,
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
      projectId: order.projectId,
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
  context.store.updateIncident(open.id, {
    ...patch,
    ...(warning === undefined
      ? {}
      : { summary: `${open.summary}\n\nWarning: ${warning}` }),
    ...(resolved === true ? { resolvedAt: at } : {}),
  });
  context.publish({
    type: 'incident',
    at,
    projectId: order.projectId,
    order: order.slug,
    status: change.resolution ?? change.triageOwner,
    detail: warning ?? change.draftPrUrl ?? undefined,
  });
};

const deliveredPatchOf = (
  delivered: NonNullable<Decision['delivered']>,
  at: string,
) => {
  const artifact: OrderArtifact | null =
    delivered.artifact ??
    (delivered.prUrl !== null || delivered.prNumber !== null
      ? {
          kind: 'pr',
          url: delivered.prUrl,
          number: delivered.prNumber,
          outcome: delivered.prNumber === null ? null : 'open',
        }
      : null);
  const prUrl = artifact?.kind === 'pr' ? artifact.url : delivered.prUrl;
  const prNumber =
    artifact?.kind === 'pr' ? artifact.number : delivered.prNumber;
  const prOutcome =
    artifact?.kind === 'pr'
      ? artifact.outcome
      : prNumber === null
        ? null
        : ('open' as const);
  return {
    prUrl,
    prNumber,
    prOutcome,
    artifactJson: artifact,
    deliveredAt: at,
  };
};

const deliveredDetailOf = (
  delivered: Decision['delivered'],
): string | undefined => {
  if (delivered === undefined) return undefined;
  if (delivered.artifact?.kind === 'pr')
    return delivered.artifact.url ?? undefined;
  if (delivered.artifact?.kind === 'dir') {
    return delivered.artifact.summary ?? delivered.artifact.path;
  }
  return delivered.prUrl ?? undefined;
};

export const applyDecision = (
  context: FactoryContext,
  order: StoredOrder,
  decision: Decision,
): void => {
  const at = nowOf(context);
  applySteps(context, order, decision.steps);
  applyIncident(context, order, decision);
  const status = decision.orderStatus ?? order.status;
  context.store.updateOrder(order.id, {
    status,
    updatedAt: at,
    ...(decision.resetWorkspace === true ? { resetWorkspace: true } : {}),
    ...(decision.delivered === undefined
      ? {}
      : deliveredPatchOf(decision.delivered, at)),
  });
  if (status !== order.status) {
    context.publish({
      type: 'order',
      at,
      projectId: order.projectId,
      order: order.slug,
      status,
      detail: deliveredDetailOf(decision.delivered),
    });
  }
};
