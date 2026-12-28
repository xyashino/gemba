import {
  isDashboardSpace,
  parseGenbaSpace,
} from '../../../shared/domain/genba-space.ts';

export type SpaceRowLike = {
  w: {
    name?: string | null;
    active?: boolean;
  };
};

export type PartitionedRows<T extends SpaceRowLike> = {
  soloRows: T[];
  genbaRows: T[];
  dashboardActive: boolean;
};

export const partitionMachineRows = <T extends SpaceRowLike>(
  rows: readonly T[],
): PartitionedRows<T> => {
  const soloRows: T[] = [];
  const genbaRows: T[] = [];
  let dashboardActive = false;
  for (const row of rows) {
    const parsed = parseGenbaSpace(row.w.name);
    if (!parsed) {
      soloRows.push(row);
    } else if (parsed.cell === 'dashboard') {
      if (row.w.active) dashboardActive = true;
    } else {
      genbaRows.push(row);
    }
  }
  return { soloRows, genbaRows, dashboardActive };
};

export const dashboardSpaceNameFor = (
  genbaSpaceName: string | null | undefined,
  machine: string | null | undefined,
): string => {
  if (genbaSpaceName && genbaSpaceName.includes(':')) {
    return `${genbaSpaceName.slice(0, genbaSpaceName.lastIndexOf(':'))}:dashboard`;
  }
  return `genba:${machine ?? 'local'}:dashboard`;
};

export { isDashboardSpace, parseGenbaSpace };
