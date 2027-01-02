import type { SseEventFrame } from '@repo/contracts/events.contract';
import {
  healthContract,
  scaleCellsContract,
  shutdownContract,
  snapshotContract,
  statsContract,
} from '@repo/contracts/factory.contract';
import type {
  SnapshotQuery,
  StatsQuery,
} from '@repo/contracts/factory.contract';
import {
  listIncidentsContract,
  resolveIncidentContract,
} from '@repo/contracts/incidents.contract';
import { getOrderContract } from '@repo/contracts/jobs.contract';
import {
  cancelOrderContract,
  importOrdersContract,
  listOrdersContract,
  syncPrsContract,
} from '@repo/contracts/orders.contract';
import {
  createProjectContract,
  deleteProjectContract,
  getProjectContract,
  listProjectsContract,
  updateProjectContract,
} from '@repo/contracts/projects.contract';
import type { z } from 'zod';
import { framesOf } from './sse.ts';
import { createTransport, queryStringOf } from './transport.ts';
import type { FactoryClientOptions } from './transport.ts';

export type ListOrdersQuery = {
  projectId?: string;
  limit?: number;
  cursor?: string;
  status?: z.input<typeof listOrdersContract.in.query>['status'];
  planId?: string;
  since?: string;
  until?: string;
};

export type ListIncidentsQuery = {
  projectId?: string;
  limit?: number;
  cursor?: string;
  triageOwner?: z.input<typeof listIncidentsContract.in.query>['triageOwner'];
  openOnly?: boolean;
};

export type EventStreamOptions = {
  since?: number;
  projectId?: string;
};

export type DeleteProjectOptions = {
  force?: boolean;
};

export const createCliFactoryClient = (options: FactoryClientOptions) => {
  const transport = createTransport(options);

  const eventsStream = async function* (
    signal: AbortSignal,
    streamOptions?: EventStreamOptions,
  ): AsyncIterable<SseEventFrame> {
    const query = queryStringOf({
      since: streamOptions?.since,
      projectId: streamOptions?.projectId,
    });
    const response = await transport.send('GET', `/events${query}`, signal);
    if (response.body === null) return;
    try {
      for await (const frame of framesOf(response.body)) {
        yield frame;
      }
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  };

  return {
    health: () => transport.request('GET', '/health', healthContract.out[200]),
    snapshot: (query?: SnapshotQuery) =>
      transport.request(
        'GET',
        `/snapshot${queryStringOf({
          projectId: query?.projectId,
          sinceSeq: query?.sinceSeq,
          statsSince: query?.statsSince,
        })}`,
        snapshotContract.out[200],
      ),
    stats: (query?: StatsQuery) =>
      transport.request(
        'GET',
        `/stats${queryStringOf({
          projectId: query?.projectId,
          line: query?.line,
          since: query?.since,
        })}`,
        statsContract.out[200],
      ),
    shutdown: () =>
      transport.request('POST', '/shutdown', shutdownContract.out[200]),
    projects: {
      list: () =>
        transport.request('GET', '/projects', listProjectsContract.out[200]),
      get: (id: string) =>
        transport.request(
          'GET',
          `/projects/${encodeURIComponent(id)}`,
          getProjectContract.out[200],
        ),
      create: (body: z.input<typeof createProjectContract.in.body>) =>
        transport.request(
          'POST',
          '/projects',
          createProjectContract.out[201],
          body,
        ),
      update: (
        id: string,
        body: z.input<typeof updateProjectContract.in.body>,
      ) =>
        transport.request(
          'PATCH',
          `/projects/${encodeURIComponent(id)}`,
          updateProjectContract.out[200],
          body,
        ),
      delete: (id: string, deleteOptions?: DeleteProjectOptions) =>
        transport.request(
          'DELETE',
          `/projects/${encodeURIComponent(id)}${queryStringOf({
            force: deleteOptions?.force,
          })}`,
          deleteProjectContract.out[200],
        ),
    },
    orders: {
      list: (query?: ListOrdersQuery) =>
        transport.request(
          'GET',
          `/orders${queryStringOf({
            projectId: query?.projectId,
            limit: query?.limit,
            cursor: query?.cursor,
            status: query?.status,
            planId: query?.planId,
            since: query?.since,
            until: query?.until,
          })}`,
          listOrdersContract.out[200],
        ),
      get: (id: string) =>
        transport.request(
          'GET',
          `/orders/${encodeURIComponent(id)}`,
          getOrderContract.out[200],
        ),
      import: (body: z.input<typeof importOrdersContract.in.body>) =>
        transport.request(
          'POST',
          '/orders/import',
          importOrdersContract.out[200],
          body,
        ),
      cancel: (id: string) =>
        transport.request(
          'POST',
          `/orders/${encodeURIComponent(id)}/cancel`,
          cancelOrderContract.out[200],
        ),
      syncPrs: (body: z.input<typeof syncPrsContract.in.body>) =>
        transport.request(
          'POST',
          '/orders/sync-prs',
          syncPrsContract.out[200],
          body,
        ),
    },
    incidents: {
      list: (query?: ListIncidentsQuery) =>
        transport.request(
          'GET',
          `/incidents${queryStringOf({
            projectId: query?.projectId,
            limit: query?.limit,
            cursor: query?.cursor,
            triageOwner: query?.triageOwner,
            openOnly: query?.openOnly,
          })}`,
          listIncidentsContract.out[200],
        ),
      resolve: (
        id: string,
        body: z.input<typeof resolveIncidentContract.in.body>,
      ) =>
        transport.request(
          'POST',
          `/incidents/${encodeURIComponent(id)}/resolve`,
          resolveIncidentContract.out[200],
          body,
        ),
    },
    cells: {
      scale: (body: z.input<typeof scaleCellsContract.in.body>) =>
        transport.request(
          'POST',
          '/cells/scale',
          scaleCellsContract.out[200],
          body,
        ),
    },
    events: {
      stream: eventsStream,
    },
  };
};

export type CliFactoryClient = ReturnType<typeof createCliFactoryClient>;
