import { listOrdersContract } from '@repo/contracts/orders.contract';
import { nowOf } from '#application/core/context.ts';
import { BadRequest } from '#application/core/error-handling.ts';
import { pageOf } from '#application/core/paginate.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';
import { parseSince } from '#domain/stats.ts';
import { waitingOnOf } from '#domain/waiting-on.ts';

const parseBound = (
  label: 'since' | 'until',
  value: string | undefined,
  now: Date,
): string | null => {
  if (value === undefined) return null;
  const iso = parseSince(value, now);
  if (iso === null) {
    throw new BadRequest(
      `invalid ${label} value "${value}": expected <n>m|h|d|w or ISO date`,
    );
  }
  return iso;
};

const inDateWindow = (
  createdAt: string,
  sinceIso: string | null,
  untilIso: string | null,
): boolean => {
  const createdMs = Date.parse(createdAt);
  if (sinceIso !== null) {
    const sinceMs = Date.parse(sinceIso);
    const ok =
      Number.isNaN(createdMs) || Number.isNaN(sinceMs)
        ? createdAt >= sinceIso
        : createdMs >= sinceMs;
    if (!ok) return false;
  }
  if (untilIso !== null) {
    const untilMs = Date.parse(untilIso);
    const ok =
      Number.isNaN(createdMs) || Number.isNaN(untilMs)
        ? createdAt <= untilIso
        : createdMs <= untilMs;
    if (!ok) return false;
  }
  return true;
};

export const listOrdersProcedure = cliProcedure({
  schema: withZodSchema(listOrdersContract),
})({
  handler: ({ query }, ctx) => {
    const now = new Date(nowOf(ctx));
    const sinceIso = parseBound('since', query.since, now);
    const untilIso = parseBound('until', query.until, now);
    if (sinceIso !== null && untilIso !== null && sinceIso > untilIso) {
      throw new BadRequest(
        `invalid date window: since (${sinceIso}) is after until (${untilIso})`,
      );
    }
    const all = ctx.store.listOrders(query.projectId);
    const byProjectSlug = new Map(
      all.map((order) => [`${order.projectId}:${order.slug}`, order]),
    );
    const matching = all.filter(
      (order) =>
        (query.status === undefined || order.status === query.status) &&
        (query.planId === undefined || order.planId === query.planId) &&
        inDateWindow(order.createdAt, sinceIso, untilIso),
    );
    const page = pageOf(matching, query);
    return {
      code: 200 as const,
      ...page,
      items: page.items.map((order) => ({
        ...order,
        waitingOn: waitingOnOf(order, (slug) =>
          byProjectSlug.get(`${order.projectId}:${slug}`),
        ),
      })),
    };
  },
});
