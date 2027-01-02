import { hostname } from 'node:os';
import { snapshotContract } from '@repo/contracts/factory.contract';
import { nowOf } from '#application/core/context.ts';
import { BadRequest } from '#application/core/error-handling.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';
import { isPlaceholderProject, visibleProjects } from '#domain/projects.ts';
import { computeStats, parseSince } from '#domain/stats.ts';
import { waitingOnOf } from '#domain/waiting-on.ts';

export const snapshotProcedure = cliProcedure({
  schema: withZodSchema(snapshotContract),
})({
  handler: ({ query }, ctx) => {
    const seq = ctx.store.latestEventSeq();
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

    const allOrders = ctx.store.listOrders(query.projectId);
    const byProjectSlug = new Map(
      allOrders.map((order) => [`${order.projectId}:${order.slug}`, order]),
    );
    const orders = allOrders.map((order) => ({
      ...order,
      waitingOn: waitingOnOf(order, (slug) =>
        byProjectSlug.get(`${order.projectId}:${slug}`),
      ),
    }));
    const allIncidents = ctx.store.listIncidents(query.projectId);
    const incidents = allIncidents.filter(
      (incident) => incident.resolvedAt === null,
    );
    const stats = computeStats({
      orders: allOrders,
      jobs: ctx.store.listJobs(query.projectId),
      incidents: allIncidents,
      steps: ctx.store.listSteps(query.projectId),
      projectId: query.projectId,
      since: query.statsSince,
      sinceIso,
    });

    const rawProjects = ctx.store.listProjects();
    const projects = rawProjects.some(isPlaceholderProject)
      ? visibleProjects(
          rawProjects,
          query.projectId === undefined || query.projectId === 'default'
            ? allOrders
            : ctx.store.listOrders('default'),
        )
      : rawProjects;
    return {
      code: 200 as const,
      unchanged: false as const,
      seq,
      health: {
        host: hostname(),
        version: ctx.version,
        projectsCount: projects.length,
        pid: process.pid,
        eventSeq: seq,
        ...ctx.supervisor.status(),
      },
      projects,
      orders,
      incidents,
      stats,
    };
  },
});
