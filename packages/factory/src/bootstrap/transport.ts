import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { createSystemClock } from '@repo/os-kit/process/system-clock';
import { createEdaEventBus } from '../adapters/eda/event-bus.adapter.ts';
import { createSqliteStore } from '../adapters/sqlite/store.ts';
import { createTursoStore } from '../adapters/turso/store.ts';
import type { CreateTransport } from '../adapters/hono/types.ts';
import type { FactoryContext } from '../application/core/context.ts';
import { createLineLoader } from '../application/core/lines.ts';
import type { TransportContext } from '../application/core/procedure.ts';
import type { StorePort } from '../application/ports/store.port.ts';
import {
  noopTelemetrySink,
  type TelemetrySink,
} from '../application/ports/telemetry.port.ts';
import { ID_BYTES } from '../config.ts';

export type TransportDeps = Omit<TransportContext, 'bearer' | 'signal'>;

export type StoreAdapterKind = 'local' | 'turso';

export type FactoryRuntimeOptions = {
  dbPath: string;
  readRepo: (path: string) => string | undefined;
  storeAdapter?: StoreAdapterKind;
  env?: Readonly<Record<string, string | undefined>>;
  warn?: (message: string) => void;
  telemetry?: TelemetrySink;
};

const resolveMachineId = (
  env: Readonly<Record<string, string | undefined>>,
): string => {
  const configured = env['GENBA_MACHINE_ID']?.trim();
  return configured && configured.length > 0 ? configured : hostname();
};

const createConfiguredStore = async ({
  dbPath,
  storeAdapter = 'local',
  env = process.env,
  warn = (message) => console.warn(message),
}: Pick<
  FactoryRuntimeOptions,
  'dbPath' | 'storeAdapter' | 'env' | 'warn'
>): Promise<StorePort> => {
  if (storeAdapter === 'turso') {
    const url = env['GENBA_DB_URL']?.trim();
    const authToken = env['GENBA_DB_TOKEN']?.trim();
    if (!url || !authToken) {
      const missing = [
        ...(!url ? ['GENBA_DB_URL'] : []),
        ...(!authToken ? ['GENBA_DB_TOKEN'] : []),
      ];
      warn(
        `store.adapter is "turso" but missing ${missing.join(', ')}; falling back to local SQLite store`,
      );
      return createSqliteStore(dbPath);
    }
    return createTursoStore({ url, authToken });
  }
  return createSqliteStore(dbPath);
};

export const createTransport =
  (deps: TransportDeps): CreateTransport =>
  ({ bearer, signal }) => ({ ...deps, bearer, signal });

export const createFactoryCore = async ({
  dbPath,
  readRepo,
  storeAdapter = 'local',
  env = process.env,
  warn = (message) => console.warn(message),
  telemetry = noopTelemetrySink,
}: FactoryRuntimeOptions) => {
  const store = await createConfiguredStore({
    dbPath,
    storeAdapter,
    env,
    warn,
  });
  const events = createEdaEventBus(store);
  const context: FactoryContext = {
    store,
    clock: createSystemClock(),
    newId: (prefix) => `${prefix}-${randomBytes(ID_BYTES).toString('hex')}`,
    publish: events.publish,
    lineOf: createLineLoader(readRepo),
    machineId: resolveMachineId(env),
    telemetry,
  };
  return { store, events, context };
};
