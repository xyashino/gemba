import {
  recordCellEventContract,
  trackRunnerContract,
} from '@repo/contracts/factory.contract';
import {
  claimJobContract,
  completeJobContract,
} from '@repo/contracts/jobs.contract';
import type { z } from 'zod';
import { createTransport } from './transport.ts';
import type { FactoryClientOptions } from './transport.ts';

export const createCellFactoryClient = (options: FactoryClientOptions) => {
  const transport = createTransport(options);

  return {
    claim: (body: z.input<typeof claimJobContract.in.body>) =>
      transport.request(
        'POST',
        '/cells/claims',
        claimJobContract.out[200],
        body,
      ),
    trackRunner: (body: z.input<typeof trackRunnerContract.in.body>) =>
      transport.request(
        'POST',
        '/cells/runner',
        trackRunnerContract.out[200],
        body,
      ),
    recordEvent: (body: z.input<typeof recordCellEventContract.in.body>) =>
      transport.request(
        'POST',
        '/cells/events',
        recordCellEventContract.out[200],
        body,
      ),
    completeJob: (
      id: string,
      body: z.input<typeof completeJobContract.in.body>,
    ) =>
      transport.request(
        'POST',
        `/jobs/${encodeURIComponent(id)}/complete`,
        completeJobContract.out[200],
        body,
      ),
  };
};

export type CellFactoryClient = ReturnType<typeof createCellFactoryClient>;
