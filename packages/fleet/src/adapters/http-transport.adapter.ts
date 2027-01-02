import { createCliFactoryClient } from '@repo/factory-client/cli-client';
import type { CliFactoryClient } from '@repo/factory-client/cli-client';
import type { FactoryFetch } from '@repo/factory-client/transport';
import type {
  WorkerConnectResult,
  WorkerTarget,
  WorkerTransportPort,
} from '../ports/worker-transport.port.ts';

export type HttpWorkerEndpoint = {
  url: string;
  token: string;
  fetch?: FactoryFetch;
  timeoutMs?: number;
};

export type HttpWorkerTransportOptions = {
  resolveEndpoint: (target: WorkerTarget) => HttpWorkerEndpoint | null;
};

const errorMessageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const createHttpWorkerTransport = (
  options: HttpWorkerTransportOptions,
): WorkerTransportPort => {
  const clients = new Map<string, CliFactoryClient>();

  return {
    connect: async (target: WorkerTarget): Promise<WorkerConnectResult> => {
      const endpoint = options.resolveEndpoint(target);
      if (endpoint === null) {
        return { status: 'no_daemon' };
      }
      const client = createCliFactoryClient(endpoint);
      try {
        const health = await client.health();
        clients.set(target.machineId, client);
        return {
          status: 'connected',
          client,
          eventSeq: health.eventSeq,
        };
      } catch (error) {
        clients.delete(target.machineId);
        return {
          status: 'error',
          message: errorMessageOf(error),
        };
      }
    },
    disconnect: async (machineId: string): Promise<void> => {
      clients.delete(machineId);
    },
    clientFor: (machineId: string): CliFactoryClient | null =>
      clients.get(machineId) ?? null,
  };
};
