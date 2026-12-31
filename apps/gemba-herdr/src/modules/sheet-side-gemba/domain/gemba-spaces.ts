import {
  isDashboardSpace,
  parseGembaSpace,
} from '../../../shared/domain/gemba-space.ts';

export type SpaceRowLike = {
  w: {
    name?: string | null;
    active?: boolean;
  };
};

export type GembaSpaceLike = {
  name?: string | null;
  active?: boolean;
  machine?: string | null;
  folder?: string | null;
};

export type GembaMachineLike = {
  name: string;
  state?: string;
};

export type GembaDashboardTarget = {
  machine: string | null;
  folder: string | null;
};

export type PartitionedRows<T extends SpaceRowLike> = {
  soloRows: T[];
  gembaRows: T[];
  dashboardActive: boolean;
};

const firstFolderForMachine = (
  spaces: readonly GembaSpaceLike[],
  machine: string | null,
): string | null =>
  spaces.find((s) => (s.machine ?? null) === machine && Boolean(s.folder))
    ?.folder ?? null;

export const partitionMachineRows = <T extends SpaceRowLike>(
  rows: readonly T[],
): PartitionedRows<T> => {
  const soloRows: T[] = [];
  const gembaRows: T[] = [];
  let dashboardActive = false;
  for (const row of rows) {
    const parsed = parseGembaSpace(row.w.name);
    if (!parsed) {
      soloRows.push(row);
    } else if (parsed.cell === 'dashboard') {
      if (row.w.active) dashboardActive = true;
    } else {
      gembaRows.push(row);
    }
  }
  return { soloRows, gembaRows, dashboardActive };
};

export const resolveGembaDashboardTarget = (
  spaces: readonly GembaSpaceLike[],
  machines: readonly GembaMachineLike[],
  hasGemba: (machine: string | null) => boolean,
): GembaDashboardTarget => {
  const active = spaces.find((s) => s.active);
  const activeMachine = active ? (active.machine ?? null) : null;
  if (active && hasGemba(activeMachine)) {
    return { machine: activeMachine, folder: active.folder ?? null };
  }
  if (hasGemba(null)) {
    return { machine: null, folder: firstFolderForMachine(spaces, null) };
  }
  const connectedWithGemba = machines.find(
    (m) => m.state === 'connected' && hasGemba(m.name),
  );
  if (connectedWithGemba) {
    return {
      machine: connectedWithGemba.name,
      folder: firstFolderForMachine(spaces, connectedWithGemba.name),
    };
  }
  if (active) {
    return { machine: activeMachine, folder: active.folder ?? null };
  }
  return { machine: null, folder: null };
};

export const dashboardSpaceNameFor = (
  gembaSpaceName: string | null | undefined,
  machine: string | null | undefined,
): string => {
  if (gembaSpaceName && gembaSpaceName.includes(':')) {
    return `${gembaSpaceName.slice(0, gembaSpaceName.lastIndexOf(':'))}:dashboard`;
  }
  return `genba:${machine ?? 'local'}:dashboard`;
};

export { isDashboardSpace, parseGembaSpace };
