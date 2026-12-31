import { importOrdersContract } from '@repo/contracts/orders.contract';
import { DEFAULT_PROJECT_ID } from '@repo/contracts/projects.contract';
import type { z } from 'zod';
import { resolveOrderDag } from '@repo/line/order';
import { describeFindings, findSecrets } from '@repo/line/secrets';
import { initialSteps } from '#domain/schedule.ts';
import type { StoredOrder } from '#application/ports/store.port.ts';
import type { FactoryContext } from '#application/core/context.ts';
import { nowOf } from '#application/core/context.ts';
import {
  InvalidOrderGraph,
  NotFound,
  SecretFound,
} from '#application/core/error-handling.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';
import { applyDecision } from '#application/services/orders/apply-decision.ts';
import { cancelQueuedDescendants } from '#application/services/orders/cancel-queued-descendants.ts';

const EDITABLE_STATUSES = new Set(['queued', 'blocked']);

type ImportInput = z.output<typeof importOrdersContract.in.body>;
type IncomingOrder = ImportInput['orders'][number];

const refuseSecrets = (orders: ImportInput['orders']): void => {
  const findings = orders.flatMap((order) => [
    ...findSecrets(`order ${order.slug} slug`, order.slug),
    ...findSecrets(`order ${order.slug} title`, order.title),
    ...findSecrets(`order ${order.slug} body`, order.body),
  ]);
  if (findings.length > 0) {
    throw new SecretFound(
      `secret found, nothing imported: ${describeFindings(findings)}`,
    );
  }
};

const hasOrderChanges = (
  existing: StoredOrder,
  incoming: IncomingOrder,
): boolean =>
  existing.title !== incoming.title ||
  existing.body !== incoming.body ||
  existing.line !== incoming.line ||
  existing.type !== incoming.type ||
  existing.priority !== incoming.priority ||
  existing.parentSlug !== incoming.parentSlug ||
  existing.planId !== incoming.planId ||
  (incoming.issueNumber !== null &&
    existing.issueNumber !== incoming.issueNumber) ||
  (incoming.issueUrl !== null && existing.issueUrl !== incoming.issueUrl) ||
  (incoming.externalRef !== undefined &&
    existing.externalRef !== incoming.externalRef) ||
  (incoming.inputJson !== undefined &&
    JSON.stringify(existing.inputJson) !== JSON.stringify(incoming.inputJson));

const orderedOf = (
  incoming: ImportInput['orders'],
  known: ReadonlySet<string>,
): ImportInput['orders'] => {
  const bySlug = new Map(incoming.map((order) => [order.slug, order]));
  try {
    return resolveOrderDag(
      incoming.map((order) => ({
        ...order,
        parentSlug:
          order.parentSlug !== null && known.has(order.parentSlug)
            ? null
            : order.parentSlug,
        status: 'queued',
      })),
    ).ordered.map((order) => bySlug.get(order.slug)!);
  } catch (error) {
    throw new InvalidOrderGraph(
      error instanceof Error ? error.message : 'invalid order graph',
    );
  }
};

const shouldCancelForIssueSync = (
  order: StoredOrder,
  cancelSet: ReadonlySet<number>,
  activeSet: ReadonlySet<number> | null,
): boolean => {
  if (order.status !== 'queued' || order.issueNumber === null) return false;
  if (cancelSet.has(order.issueNumber)) return true;
  if (activeSet !== null && !activeSet.has(order.issueNumber)) return true;
  return false;
};

const importOrders = (
  context: FactoryContext,
  {
    projectId: rawProjectId,
    orders,
    cancelIssueNumbers,
    activeIssueNumbers,
  }: ImportInput,
): {
  imported: number;
  updated: number;
  cancelled: number;
  skipped: number;
} => {
  const projectId = rawProjectId ?? DEFAULT_PROJECT_ID;
  const project = context.store.getProject(projectId);
  if (project === undefined) {
    throw new NotFound(`project ${projectId} missing`);
  }
  const existingOrders = context.store.listOrders(projectId);
  const bySlug = new Map(existingOrders.map((order) => [order.slug, order]));
  const known = new Set(bySlug.keys());
  const incoming: IncomingOrder[] = [];
  const updates: { existing: StoredOrder; next: IncomingOrder }[] = [];
  let skipped = 0;

  for (const order of orders) {
    const existing = bySlug.get(order.slug);
    if (existing === undefined) {
      incoming.push(order);
      continue;
    }
    if (
      EDITABLE_STATUSES.has(existing.status) &&
      hasOrderChanges(existing, order)
    ) {
      updates.push({ existing, next: order });
      continue;
    }
    skipped += 1;
  }

  refuseSecrets([...incoming, ...updates.map(({ next }) => next)]);

  const ordered = orderedOf(incoming, known).map((order) => ({
    order,
    steps: initialSteps(
      context.lineOf(
        order.line,
        order.runOptions?.fallbackLine,
        project.rootPath,
      ),
    ),
  }));
  for (const { next } of updates) {
    context.lineOf(next.line, next.runOptions?.fallbackLine, project.rootPath);
  }
  const cancelSet = new Set(cancelIssueNumbers ?? []);
  const activeSet =
    activeIssueNumbers === undefined ? null : new Set(activeIssueNumbers);
  const toCancel = existingOrders.filter((order) =>
    shouldCancelForIssueSync(order, cancelSet, activeSet),
  );
  const beforeCancelled = new Set(
    existingOrders
      .filter((order) => order.status === 'cancelled')
      .map((order) => order.id),
  );
  const at = nowOf(context);
  let cancelled = 0;

  context.store.transaction(() => {
    for (const { order, steps } of ordered) {
      const id = context.newId('ord');
      context.store.insertOrder(
        {
          ...order,
          id,
          projectId,
          status: 'queued',
          externalRef:
            order.externalRef ??
            (order.issueNumber !== null ? `#${order.issueNumber}` : null),
          inputJson: order.inputJson ?? null,
          artifactJson: null,
          prUrl: null,
          prNumber: null,
          prOutcome: null,
          resetWorkspace: false,
          runOptions: order.runOptions ?? null,
          createdAt: at,
          updatedAt: at,
          startedAt: null,
          deliveredAt: null,
          mergedAt: null,
        },
        steps.map((step) => ({
          ...step,
          id: context.newId('step'),
          projectId,
          orderId: id,
          evidence: null,
          startedAt: null,
          finishedAt: null,
        })),
      );
    }
    for (const { existing, next } of updates) {
      context.store.updateOrder(existing.id, {
        title: next.title,
        body: next.body,
        line: next.line,
        type: next.type,
        priority: next.priority,
        parentSlug: next.parentSlug,
        planId: next.planId,
        ...(next.externalRef !== undefined
          ? { externalRef: next.externalRef }
          : {}),
        ...(next.inputJson !== undefined ? { inputJson: next.inputJson } : {}),
        ...(next.issueNumber !== null ? { issueNumber: next.issueNumber } : {}),
        ...(next.issueUrl !== null ? { issueUrl: next.issueUrl } : {}),
        ...(next.runOptions !== undefined
          ? { runOptions: next.runOptions }
          : {}),
        updatedAt: at,
      });
    }
    for (const order of toCancel) {
      const current = context.store.findOrder(order.id);
      if (current === undefined || current.status !== 'queued') continue;
      applyDecision(context, current, { steps: [], orderStatus: 'cancelled' });
      cancelQueuedDescendants(context, current);
    }
    cancelled = context.store
      .listOrders(projectId)
      .filter(
        (order) =>
          order.status === 'cancelled' && !beforeCancelled.has(order.id),
      ).length;
  });

  for (const { order } of ordered) {
    context.publish({
      type: 'order',
      at,
      projectId,
      order: order.slug,
      status: 'queued',
    });
  }
  for (const { existing } of updates) {
    context.publish({
      type: 'order',
      at,
      projectId,
      order: existing.slug,
      status: existing.status,
      detail: 'updated from issue',
    });
  }
  return {
    imported: ordered.length,
    updated: updates.length,
    cancelled,
    skipped,
  };
};

export const importOrdersProcedure = cliProcedure({
  schema: withZodSchema(importOrdersContract),
})({
  handler: ({ body }, ctx) => ({
    code: 200 as const,
    ...importOrders(ctx, body),
  }),
});
