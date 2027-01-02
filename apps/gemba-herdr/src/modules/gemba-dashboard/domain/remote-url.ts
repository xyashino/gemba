import type { MachineId, MachineSession, ProjectSummary } from './models.ts';

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const SCP_REMOTE_RE = /^(?:[^@]+@)?([^:/]+):(.+)$/;
const DOT_GIT_RE = /\.git$/i;
const TRAILING_SLASHES_RE = /\/+$/;
const LEADING_SLASHES_RE = /^\/+/;

export type MachineEligibility = {
  machineId: MachineId;
  label: string;
  version: string | null;
  runningCount: number;
  queuedCount: number;
  eligible: boolean;
  reason: string | null;
  projectId: string | null;
  projectName: string | null;
  host: string | null;
};

const repoNameFromRemoteUrl = (
  raw: string | null | undefined,
): string | null => {
  const normalized = normalizeRemoteUrl(raw);
  if (!normalized) return null;
  const parts = normalized.split('/');
  return parts[parts.length - 1] ?? null;
};

const matchFallbackProject = (
  projects: readonly ProjectSummary[],
  localRemoteUrl: string | null | undefined,
): ProjectSummary | null => {
  const realProjects = projects.filter(
    (project) => !isPlaceholderProject(project),
  );
  const candidates = realProjects.filter(
    (project) => projectRemoteUrlOf(project) === null,
  );
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0]!;
  const repoName = repoNameFromRemoteUrl(localRemoteUrl);
  if (repoName) {
    const byName = candidates.find(
      (project) => project.name.trim().toLowerCase() === repoName,
    );
    if (byName) return byName;
  }
  return null;
};

export const projectRemoteUrlOf = (project: ProjectSummary): string | null => {
  if (typeof project.remoteUrl === 'string' && project.remoteUrl.trim()) {
    return project.remoteUrl.trim();
  }
  const cfg = project.configJson;
  if (!cfg || typeof cfg !== 'object') return null;
  for (const key of ['remoteUrl', 'gitRemote', 'originUrl', 'repoUrl']) {
    const val = cfg[key];
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  }
  return null;
};

export const isPlaceholderProject = (
  project: Pick<ProjectSummary, 'id' | 'rootPath'>,
): boolean =>
  project.id === 'default' && project.rootPath.trim() === '__default__';

export const visibleProjects = (
  projects: readonly ProjectSummary[],
  orders: readonly { projectId?: string | null }[],
): ProjectSummary[] => {
  const usedIds = new Set<string>();
  for (const order of orders) {
    if (order.projectId) usedIds.add(order.projectId);
  }
  return projects.filter(
    (project) => !isPlaceholderProject(project) || usedIds.has(project.id),
  );
};

export const normalizeRemoteUrl = (
  raw: string | null | undefined,
): string | null => {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  let host = '';
  let path = '';
  if (SCHEME_RE.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      host = parsed.hostname.toLowerCase();
      path = parsed.pathname;
    } catch {
      return null;
    }
  } else {
    const match = SCP_REMOTE_RE.exec(trimmed);
    if (!match || !match[1] || !match[2]) return null;
    host = match[1].toLowerCase();
    path = match[2];
  }
  const cleanPath = path
    .replace(LEADING_SLASHES_RE, '')
    .replace(TRAILING_SLASHES_RE, '')
    .replace(DOT_GIT_RE, '')
    .replace(TRAILING_SLASHES_RE, '')
    .toLowerCase();
  if (host.length === 0 || cleanPath.length === 0) return null;
  return `${host}/${cleanPath}`;
};

export const matchProjectByRemoteUrl = (
  projects: readonly ProjectSummary[],
  localRemoteUrl: string | null | undefined,
): ProjectSummary | null => {
  const target = normalizeRemoteUrl(localRemoteUrl);
  if (target === null) return null;
  for (const project of projects) {
    const candidate = normalizeRemoteUrl(projectRemoteUrlOf(project));
    if (candidate !== null && candidate === target) return project;
  }
  return null;
};

export const machineEligibilityOf = (
  session: MachineSession,
  localRemoteUrl: string | null | undefined,
  localRepoAvailable = true,
): MachineEligibility => {
  const runningCount = session.orders.filter(
    (order) => order.status === 'running',
  ).length;
  const queuedCount = session.orders.filter(
    (order) => order.status === 'queued',
  ).length;
  const base = {
    machineId: session.id,
    label: session.label,
    version: session.version,
    runningCount,
    queuedCount,
    host: session.host,
  };
  if (!localRepoAvailable) {
    return {
      ...base,
      eligible: false,
      reason: 'repo not cloned locally',
      projectId: null,
      projectName: null,
    };
  }
  const conn = session.connection.state;
  if (conn === 'machine_offline') {
    return {
      ...base,
      eligible: false,
      reason: 'offline',
      projectId: null,
      projectName: null,
    };
  }
  if (conn === 'no_daemon') {
    return {
      ...base,
      eligible: false,
      reason: 'no_daemon',
      projectId: null,
      projectName: null,
    };
  }
  if (conn === 'needs_login') {
    return {
      ...base,
      eligible: false,
      reason: 'needs_login',
      projectId: null,
      projectName: null,
    };
  }
  if (conn !== 'live') {
    return {
      ...base,
      eligible: false,
      reason: conn,
      projectId: null,
      projectName: null,
    };
  }
  const matched =
    matchProjectByRemoteUrl(session.projects, localRemoteUrl) ??
    matchFallbackProject(session.projects, localRemoteUrl);
  if (!matched) {
    return {
      ...base,
      eligible: false,
      reason: 'repo not registered',
      projectId: null,
      projectName: null,
    };
  }
  return {
    ...base,
    eligible: true,
    reason: null,
    projectId: matched.id,
    projectName: matched.name,
  };
};
