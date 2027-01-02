import type { DashboardTarget, ProjectSummary } from './models.ts';
import { isPlaceholderProject } from './remote-url.ts';

export type SpaceTargetLike = {
  machine?: string | null;
  folder?: string | null;
  name?: string | null;
};

export type DiscoveredTarget = {
  machine: string | null;
  cwd: string;
  label: string;
};

export type TargetGroup = {
  machine: string | null;
  label: string;
  targets: DiscoveredTarget[];
};

const normalizeMachine = (machine: string | null | undefined): string | null =>
  typeof machine === 'string' && machine.trim().length > 0
    ? machine.trim()
    : null;

const folderBasename = (folder: string): string => {
  const trimmed = folder.replace(/[\\/]+$/, '');
  if (!trimmed) return folder;
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
};

const compareTargets = (a: DiscoveredTarget, b: DiscoveredTarget): number => {
  if (a.machine !== b.machine) {
    if (a.machine === null) return -1;
    if (b.machine === null) return 1;
    return a.machine.localeCompare(b.machine);
  }
  const labelOrder = a.label.localeCompare(b.label);
  if (labelOrder !== 0) return labelOrder;
  return a.cwd.localeCompare(b.cwd);
};

export const machineLabelOf = (machine: string | null | undefined): string =>
  normalizeMachine(machine) ?? 'This computer';

export const formatTargetLabel = (target: DashboardTarget): string => {
  const machineLabel = machineLabelOf(target.machine);
  if (!target.cwd) return machineLabel;
  return `${machineLabel} · ${folderBasename(target.cwd)}`;
};

export const isSameTarget = (a: DashboardTarget, b: DashboardTarget): boolean =>
  normalizeMachine(a.machine) === normalizeMachine(b.machine) &&
  (a.cwd ?? null) === (b.cwd ?? null);

export const discoverTargets = (
  spaces: readonly SpaceTargetLike[],
): DiscoveredTarget[] => {
  const seen = new Set<string>();
  const targets: DiscoveredTarget[] = [];

  for (const space of spaces) {
    const cwd = typeof space.folder === 'string' ? space.folder.trim() : '';
    if (!cwd) continue;
    const machine = normalizeMachine(space.machine);
    const key = `${machine ?? ''}\0${cwd}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({ machine, cwd, label: folderBasename(cwd) });
  }

  return targets.sort(compareTargets);
};

export const resolveLocalRepoCwd = (
  localProjects: readonly (Pick<ProjectSummary, 'adapter' | 'rootPath'> & {
    id?: string;
  })[],
  allSpaces: readonly SpaceTargetLike[],
  fallbackCwd: string | null,
): string | null => {
  const isRealRootPath = (
    project: Pick<ProjectSummary, 'rootPath'> & { id?: string },
  ): boolean => {
    const trimmed = project.rootPath.trim();
    if (trimmed.length === 0 || trimmed === '__default__') return false;
    return !(
      project.id !== undefined &&
      isPlaceholderProject({ id: project.id, rootPath: project.rootPath })
    );
  };
  const gitProject =
    localProjects.find(
      (project) => project.adapter === 'git-forge' && isRealRootPath(project),
    ) ?? localProjects.find((project) => isRealRootPath(project));
  if (gitProject) return gitProject.rootPath.trim();

  const localSpaces = allSpaces.filter(
    (space) => normalizeMachine(space.machine) === null,
  );
  const gembaSpace = localSpaces.find(
    (space) =>
      typeof space.name === 'string' &&
      space.name.startsWith('genba:') &&
      typeof space.folder === 'string' &&
      space.folder.trim().length > 0,
  );
  if (gembaSpace?.folder) return gembaSpace.folder.trim();

  if (fallbackCwd && fallbackCwd.trim().length > 0) return fallbackCwd.trim();
  const firstLocal = localSpaces.find(
    (space) =>
      typeof space.folder === 'string' && space.folder.trim().length > 0,
  );
  return firstLocal?.folder ? firstLocal.folder.trim() : null;
};

export const groupTargetsByMachine = (
  targets: readonly DiscoveredTarget[],
): TargetGroup[] => {
  const groups: TargetGroup[] = [];
  const byMachine = new Map<string | null, TargetGroup>();

  for (const target of targets) {
    let group = byMachine.get(target.machine);
    if (!group) {
      group = {
        machine: target.machine,
        label: machineLabelOf(target.machine),
        targets: [],
      };
      byMachine.set(target.machine, group);
      groups.push(group);
    }
    group.targets.push(target);
  }

  return groups;
};
