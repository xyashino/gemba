import { snapshotContract } from '@repo/contracts/factory.contract';
import { nowOf } from '#application/core/context.ts';
import { BadRequest } from '#application/core/error-handling.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';
import { computeStats, parseSince } from '#domain/stats.ts';
import { waitingOnOf } from '#domain/waiting-on.ts';

export const snapshotProcedure = cliProcedure({
  schema: withZodSchema(snapshotContract),
})({
  handler: async ({ query }, ctx) => {
    const seq = await ctx.store.latestEventSeq();
    if (query.sinceSeq !== undefined && query.sinceSeq === seq) {
      return {
        code: 200 as const,
        unchanged: true as const,
        seq,
      };
    }

    const sinceIso =
      query.statsSince === undefined
        ? null
        : parseSince(query.statsSince, new Date(nowOf(ctx)));
    if (query.statsSince !== undefined && sinceIso === null) {
      throw new BadRequest(
        `invalid statsSince value "${query.statsSince}": expected <n>m|h|d|w or ISO date`,
      );
    }

    const allOrders = await ctx.store.listOrders();
    const bySlug = new Map(allOrders.map((order) => [order.slug, order]));
    const orders = allOrders.map((order) => ({
      ...order,
      waitingOn: waitingOnOf(order, (slug) => bySlug.get(slug)),
    }));
    const allIncidents = await ctx.store.listIncidents();
    const incidents = allIncidents.filter(
      (incident) => incident.resolvedAt === null,
    );
    const stats = computeStats({
      orders: allOrders,
      jobs: await ctx.store.listJobs(),
      incidents: allIncidents,
      steps: await ctx.store.listSteps(),
      since: query.statsSince,
      sinceIso,
    });

    return {
      code: 200 as const,
      unchanged: false as const,
      seq,
      health: {
        repoRoot: ctx.repoRoot,
        pid: process.pid,
        eventSeq: seq,
        ...(await ctx.supervisor.status()),
      },
      orders,
      incidents,
      stats,
    };
  },
});
