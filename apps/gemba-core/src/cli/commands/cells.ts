import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError } from '../context.ts';
import { requireDaemon } from '../daemon-link.ts';
import { table } from '../output.ts';

const MAX_CELLS = 32;

export type CellListOptions = {
  json: boolean;
};

export type CellScaleOptions = {
  force?: boolean;
};

const countOf = (value: string): number => {
  const count = Number(value);
  if (!/^\d+$/.test(value) || count > MAX_CELLS) {
    throw new CliError(`cell count must be 0-${MAX_CELLS}, found "${value}"`);
  }
  return count;
};

export const runCellList = async (
  deps: CliDeps,
  options: CellListOptions,
): Promise<number> => {
  const { health } = await requireDaemon(deps);
  if (options.json) {
    deps.out(
      JSON.stringify(
        {
          desired: health.desired,
          crashLoop: health.crashLoop,
          cells: health.cells,
        },
        null,
        2,
      ),
    );
    return EXIT.ok;
  }
  deps.out(
    health.cells.length === 0
      ? `cells 0/${health.desired}${health.crashLoop ? ' (crash loop)' : ''}`
      : table(
          ['CELL', 'STATE', 'PID', 'JOB', 'STARTED'],
          health.cells.map((cell) => [
            cell.cellId,
            cell.state,
            String(cell.pid),
            cell.jobId ?? '-',
            cell.startedAt,
          ]),
        ),
  );
  return EXIT.ok;
};

export const runCellScale = async (
  deps: CliDeps,
  requested: string,
  options: CellScaleOptions = {},
): Promise<number> => {
  const count = countOf(requested);
  const { api } = await requireDaemon(deps);
  await api.cells.scale({
    count,
    ...(options.force ? { force: true } : {}),
  });
  deps.out(`scaled to ${count} cell(s)`);
  return EXIT.ok;
};
