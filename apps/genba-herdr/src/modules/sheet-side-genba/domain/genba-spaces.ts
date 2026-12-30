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

export type GenbaSpaceLike = {
  name?: string | null;
  active?: boolean;
  machine?: string | null;
  folder?: string | null;
};

export type GenbaMachineLike = {
  name: string;
  state?: string;
};

export type GenbaDashboardTarget = {
  machine: string | null;
  folder: string | null;
};

export type PartitionedRows<T extends SpaceRowLike> = {
  soloRows: T[];
  genbaRows: T[];
  dashboardActive: boolean;
};

const firstFolderForMachine = (
  spaces: readonly GenbaSpaceLike[],
  machine: string | null,
): string | null =>
  spaces.find((s) => (s.machine ?? null) === machine && Boolean(s.folder))
    ?.folder ?? null;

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

export const resolveGenbaDashboardTarget = (
  spaces: readonly GenbaSpaceLike[],
  machines: readonly GenbaMachineLike[],
  hasGenba: (machine: string | null) => boolean,
): GenbaDashboardTarget => {
  const active = spaces.find((s) => s.active);
  const activeMachine = active ? (active.machine ?? null) : null;
  if (active && hasGenba(activeMachine)) {
    return { machine: activeMachine, folder: active.folder ?? null };
  }
  if (hasGenba(null)) {
    return { machine: null, folder: firstFolderForMachine(spaces, null) };
  }
  const connectedWithGenba = machines.find(
    (m) => m.state === 'connected' && hasGenba(m.name),
  );
  if (connectedWithGenba) {
    return {
      machine: connectedWithGenba.name,
      folder: firstFolderForMachine(spaces, connectedWithGenba.name),
    };
  }
  if (active) {
    return { machine: activeMachine, folder: active.folder ?? null };
  }
  return { machine: null, folder: null };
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
