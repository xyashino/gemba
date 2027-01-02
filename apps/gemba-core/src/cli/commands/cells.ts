import { z } from 'zod';
import { daemonCommand } from '../core/command.ts';
import { cellCountSchema } from '../daemon-helpers.ts';
import type { Health } from '../daemon-link.ts';
import { table } from '../output.ts';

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
