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

const projectRemoteUrlOf = (project: ProjectSummary): string | null => {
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
    (session.kind === 'local' &&
    session.projects.length === 1 &&
    projectRemoteUrlOf(session.projects[0]!) === null
      ? session.projects[0]!
      : null);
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
