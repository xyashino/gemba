import type { Project } from '@repo/contracts/projects.contract';

export const isPlaceholderProject = (
  project: Pick<Project, 'id' | 'rootPath'>,
): boolean =>
  project.id === 'default' && project.rootPath.trim() === '__default__';

export const visibleProjects = (
  projects: readonly Project[],
  orders: readonly { projectId: string }[],
): Project[] => {
  const usedIds = new Set(orders.map((order) => order.projectId));
  return projects.filter(
    (project) => !isPlaceholderProject(project) || usedIds.has(project.id),
  );
};
