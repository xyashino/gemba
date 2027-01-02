import { randomBytes } from 'node:crypto';
import { createSystemClock } from '@repo/os-kit/process/system-clock';
import { createEdaEventBus } from '../adapters/eda/event-bus.adapter.ts';
import { createSqliteStore } from '../adapters/sqlite/store.ts';
import type { CreateTransport } from '../adapters/hono/types.ts';
import type { FactoryContext } from '../application/core/context.ts';
import { createLineLoader } from '../application/core/lines.ts';
import type { TransportContext } from '../application/core/procedure.ts';
import { DEFAULT_FACTORY_VERSION, ID_BYTES } from '../config.ts';

export type TransportDeps = Omit<TransportContext, 'bearer' | 'signal'>;

export type FactoryRuntimeOptions = {
  dbPath: string;
  version?: string;
  readRepo: (path: string) => string | undefined;
  readHostConfig?: (path: string) => string | undefined;
  readAt?: (root: string, path: string) => string | undefined;
};

export const createTransport =
  (deps: TransportDeps): CreateTransport =>
  ({ bearer, signal }) => ({ ...deps, bearer, signal });

export const createFactoryCore = ({
  dbPath,
  version,
  readRepo,
  readHostConfig,
  readAt,
}: FactoryRuntimeOptions) => {
  const store = createSqliteStore(dbPath);
  const events = createEdaEventBus(store);
  const resolvedVersion =
    version !== undefined && version.trim().length > 0
      ? version.trim()
      : DEFAULT_FACTORY_VERSION;
  const context: FactoryContext = {
    store,
    clock: createSystemClock(),
    version: resolvedVersion,
    newId: (prefix) => `${prefix}-${randomBytes(ID_BYTES).toString('hex')}`,
    publish: events.publish,
    lineOf: createLineLoader(readRepo, {
      readHostConfig,
      readAt,
    }),
  };
  return { store, events, context };
};
