import type { LineDefinition } from '@repo/line/line';
import type { ClockPort } from '@repo/os-kit/ports/clock.port';
import type { StorePort } from '../ports/store.port.ts';
import type { TelemetrySink } from '../ports/telemetry.port.ts';

export type FactoryEvent = {
  type:
    | 'order'
    | 'job_started'
    | 'job_finished'
    | 'job_requeued'
    | 'incident'
    | 'cells'
    | 'agent';
  at: string;
  order?: string;
  station?: string;
  status?: string;
  detail?: string;
};

export type FactoryContext = {
  store: StorePort;
  clock: ClockPort;
  newId: (prefix: string) => string;
  publish: (event: FactoryEvent) => void;
  lineOf: (name: string) => LineDefinition;
  machineId?: string;
  telemetry?: TelemetrySink;
};

export const nowOf = (context: FactoryContext): string =>
  new Date(context.clock.now()).toISOString();
