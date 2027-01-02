import type { FactoryEvent as ContractFactoryEvent } from '@repo/contracts/events.contract';
import type { LineDefinition } from '@repo/line/line';
import type { ClockPort } from '@repo/os-kit/ports/clock.port';
import type { StorePort } from '../ports/store.port.ts';

export type FactoryEvent = ContractFactoryEvent;

export type FactoryContext = {
  store: StorePort;
  clock: ClockPort;
  version: string;
  newId: (prefix: string) => string;
  publish: (event: FactoryEvent) => void;
  lineOf: (
    name: string,
    fallback?: { name: string; text: string },
    projectRoot?: string,
  ) => LineDefinition;
};

export const nowOf = (context: FactoryContext): string =>
  new Date(context.clock.now()).toISOString();
