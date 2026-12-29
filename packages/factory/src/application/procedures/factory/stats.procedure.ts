import { statsContract } from '@repo/contracts/factory.contract';
import { parseSince } from '#domain/stats.ts';
import { nowOf } from '#application/core/context.ts';
import { BadRequest } from '#application/core/error-handling.ts';
import { cliProcedure } from '#application/core/procedure.ts';
import { withZodSchema } from '#application/core/schema/zod.ts';

export const statsProcedure = cliProcedure({
  schema: withZodSchema(statsContract),
})({
  handler: async ({ query }, ctx) => {
    const sinceIso =
      query.since === undefined
        ? null
        : parseSince(query.since, new Date(nowOf(ctx)));
    if (query.since !== undefined && sinceIso === null) {
      throw new BadRequest(
        `invalid since value "${query.since}": expected <n>m|h|d|w or ISO date`,
      );
    }
    const stats = await ctx.store.getStats({
      line: query.line,
      since: query.since,
      sinceIso,
    });
    return { code: 200 as const, ...stats };
  },
});
