import type { CellFactoryClient } from '@repo/factory-client/cell-client';

const SETTLED: readonly string[] = ['delivered', 'blocked', 'cancelled'];

export const untilSettled = (
  api: CellFactoryClient,
  statusOf: () => string | Promise<string>,
  done: () => void,
): CellFactoryClient => ({
  ...api,
  claim: async (body) => {
    const reply = await api.claim(body);
    if (reply.assignment === null) done();
    return reply;
  },
  completeJob: async (id, body) => {
    const reply = await api.completeJob(id, body);
    if (SETTLED.includes(await statusOf())) done();
    return reply;
  },
});
