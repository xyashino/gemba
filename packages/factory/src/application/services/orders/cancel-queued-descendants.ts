import type { StoredOrder } from '#application/ports/store.port.ts';
import type { FactoryContext } from '#application/core/context.ts';
import { applyDecision } from './apply-decision.ts';

const descendantsOf = (
  orders: readonly StoredOrder[],
  slug: string,
): StoredOrder[] =>
  orders
    .filter((order) => order.parentSlug === slug)
    .flatMap((child) => [child, ...descendantsOf(orders, child.slug)]);

export const cancelQueuedDescendants = async (
  context: FactoryContext,
  order: StoredOrder,
): Promise<void> => {
  for (const descendant of descendantsOf(
    await context.store.listOrders(),
    order.slug,
  )) {
    if (descendant.status !== 'queued') continue;
    await applyDecision(context, descendant, {
      steps: [],
      orderStatus: 'cancelled',
    });
  }
};
