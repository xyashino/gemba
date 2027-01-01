import { z } from 'zod';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError } from '../context.ts';
import { daemonCommand } from '../core/command.ts';
import type { Health } from '../daemon-link.ts';
import { requireDaemon } from '../daemon-link.ts';
import { table } from '../output.ts';

const MAX_CELLS = 32;

const cellCountSchema = z
  .string()
  .regex(/^\d+$/, `cell count must be 0-${MAX_CELLS}`)
  .transform(Number)
  .pipe(z.number().int().min(0).max(MAX_CELLS));

export type CellListOptions = {
  json: boolean;
};

export type CellScaleOptions = {
  force?: boolean;
};

type CellSnapshot = Pick<Health, 'desired' | 'crashLoop' | 'cells'>;

const formatCellList = (snapshot: CellSnapshot): string =>
  snapshot.cells.length === 0
    ? `cells 0/${snapshot.desired}${snapshot.crashLoop ? ' (crash loop)' : ''}`
    : table(
        ['CELL', 'STATE', 'PID', 'JOB', 'STARTED'],
        snapshot.cells.map((cell) => [
          cell.cellId,
          cell.state,
          String(cell.pid),
          cell.jobId ?? '-',
          cell.startedAt,
        ]),
      );

const formatCellScaled = (count: number): string =>
  `scaled to ${count} cell(s)`;

export const cellListCommand = daemonCommand({
  prefix: ['cell', 'ls'],
  summary: 'list active cells on the host gc server',
  json: true,
  handler: (_input, { health }) => ({
    desired: health.desired,
    crashLoop: health.crashLoop,
    cells: health.cells,
  }),
  format: formatCellList,
});

export const cellScaleCommand = daemonCommand({
  prefix: ['cell', 'scale'],
  summary: 'change the number of cells',
  args: z.tuple([cellCountSchema]),
  flags: z.object({
    force: z.boolean().default(false),
  }),
  handler: async ({ args: [count], flags }, { api }) => {
    await api.cells.scale({
      count,
      ...(flags.force ? { force: true } : {}),
    });
    return count;
  },
  format: formatCellScaled,
});

export const runCellList = async (
  deps: CliDeps,
  options: CellListOptions,
): Promise<number> => {
  const ctx = { deps, ...(await requireDaemon(deps)) };
  const snapshot = await cellListCommand.run({ args: [], flags: {} }, ctx);
  deps.out(
    options.json ? JSON.stringify(snapshot, null, 2) : formatCellList(snapshot),
  );
  return EXIT.ok;
};

export const runCellScale = async (
  deps: CliDeps,
  requested: string,
  options: CellScaleOptions = {},
): Promise<number> => {
  const parsed = cellCountSchema.safeParse(requested);
  if (!parsed.success) {
    throw new CliError(
      `cell count must be 0-${MAX_CELLS}, found "${requested}"`,
    );
  }
  const ctx = { deps, ...(await requireDaemon(deps)) };
  const count = await cellScaleCommand.run(
    { args: [parsed.data], flags: { force: Boolean(options.force) } },
    ctx,
  );
  deps.out(formatCellScaled(count));
  return EXIT.ok;
};
