import { resolveIncidentContract } from '@repo/contracts/incidents.contract';
import type { IncidentResolution } from '@repo/contracts/enums';
import type { Incident } from '@repo/contracts/incidents.contract';
import { redactSecrets } from '@repo/line/secrets';
import { applyResolution } from '#domain/schedule.ts';
import type { FactoryContext } from '#application/core/context.ts';
import {
  AlreadyResolved,
  InvalidState,
  NotFound,
} from '#application/core/error-handling.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';
import { applyDecision } from '#application/services/orders/apply-decision.ts';
import { cancelQueuedDescendants } from '#application/services/orders/cancel-queued-descendants.ts';

export type Resolution = {
  resolution: IncidentResolution;
  /** station id */
  stepId?: string;
  diagnosis?: string;
};

const resolveIncident = (
  context: FactoryContext,
  incidentId: string,
  { resolution, stepId, diagnosis: written }: Resolution,
): Promise<Incident> =>
  context.store.transaction(async () => {
    const diagnosis =
      written === undefined ? undefined : redactSecrets(written);
    const incident = await context.store.findIncident(incidentId);
    if (incident === undefined) {
      throw new NotFound(`incident ${incidentId} missing`);
    }
    if (incident.resolvedAt !== null) {
      throw new AlreadyResolved('incident is resolved');
    }
    const order = (await context.store.findOrder(incident.orderId))!;
    if (order.status !== 'blocked') {
      throw new InvalidState(
        `order ${order.slug} is ${order.status}: genba is still working on it`,
      );
    }
    const steps = await context.store.stepsOf(order.id);
    const decision = applyResolution(
      context.lineOf(order.line, order.runOptions?.fallbackLine),
      steps,
      resolution,
      stepId ??
        steps.find((step) => step.id === incident.stepId)?.stationId ??
        null,
      diagnosis ?? incident.diagnosis ?? incident.summary,
    );
    if ('error' in decision) {
      throw new InvalidState(decision.error);
    }
    await applyDecision(context, order, decision);
    if (resolution === 'cancel') await cancelQueuedDescendants(context, order);
    if (diagnosis !== undefined) {
      await context.store.updateIncident(incidentId, { diagnosis });
    }
    return (await context.store.findIncident(incidentId))!;
  });

export const resolveIncidentProcedure = cliProcedure({
  schema: withZodSchema(resolveIncidentContract),
})({
  handler: async ({ params, body }, ctx) => ({
    code: 200 as const,
    incident: await resolveIncident(ctx, params.id, body),
  }),
});
