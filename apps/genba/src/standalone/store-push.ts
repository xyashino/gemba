import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { pushLocalStoreToTurso } from '@repo/factory/store-push';
import { DATA_DIR, DB_FILE } from '@repo/line/runtime-paths';
import { CliError, repoRootOf, type CliDeps } from '../cli/context.ts';
import { EXIT } from '../domain/exit-codes.ts';

export type StorePushCliOptions = {
  json: boolean;
};

export const runStorePush = async (
  deps: CliDeps,
  options: StorePushCliOptions,
): Promise<number> => {
  const url = process.env['GENBA_DB_URL']?.trim();
  const authToken = process.env['GENBA_DB_TOKEN']?.trim();
  if (!url) {
    throw new CliError('GENBA_DB_URL is required for `genba store push`');
  }
  const machineId = process.env['GENBA_MACHINE_ID']?.trim() || hostname();
  const root = await repoRootOf(deps);
  const sqlitePath = join(root, DATA_DIR, DB_FILE);
  if (!existsSync(sqlitePath)) {
    throw new CliError(`local store not found at ${sqlitePath}`);
  }
  const result = await pushLocalStoreToTurso({
    sqlitePath,
    url,
    authToken,
    machineId,
  });
  if (options.json) {
    deps.out(JSON.stringify(result, null, 2));
  } else {
    deps.out(
      `pushed from ${result.machineId}: orders +${result.ordersPushed} (skipped ${result.ordersSkipped}), jobs +${result.jobsPushed} (skipped ${result.jobsSkipped})`,
    );
  }
  return EXIT.ok;
};
