import { createCellFactoryClient } from '@repo/factory-client/cell-client';
import { CELL_TOKEN_ENV, DAEMON_URL_ENV } from '@repo/line/runtime-paths';
import { hostConfigDirOf, hostDataDirOf } from '@repo/line/state-dir';
import { cellDepsOf } from './deps.ts';
import { runCellLoop } from './loop.ts';

export const runCell = async (cellId: string): Promise<number> => {
  const url = process.env[DAEMON_URL_ENV];
  const token = process.env[CELL_TOKEN_ENV];
  if (!url || !token) {
    console.error('genba __cell is started by the daemon only');
    return 1;
  }
  const api = createCellFactoryClient({ url, token });
  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => stop.abort());
  }
  await runCellLoop(
    cellDepsOf({
      cellId,
      hostConfigDir: hostConfigDirOf(),
      hostDataDir: hostDataDirOf(),
      api,
      signal: stop.signal,
      trackRunner: async (runner) => {
        await api.trackRunner({ runner });
      },
      log: (line) => console.log(`${new Date().toISOString()} ${line}`),
    }),
  );
  return 0;
};
