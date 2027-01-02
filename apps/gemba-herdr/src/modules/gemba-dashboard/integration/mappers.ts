import { normalizeHost } from '../domain/plans.ts';
import type {
  ActivityEvent,
  CheckRow,
  CreatedOrderResult,
  InboxData,
  InboxIssue,
  IncidentItem,
  OpenPrItem,
  OrderDetail,
  ProjectSummary,
  PrViewData,
  QueueData,
  SnapshotResult,
  StatsData,
} from '../domain/models.ts';

const ALREADY_UP_TO_DATE_RE = /already up to date(?:\s*\(([^)]+)\))?/i;
const UPDATED_TO_RE = /gc updated to\s+([^\s:]+)/i;
const PARTIAL_UPDATE_RE = /binary updated|restart|server stopped/i;

export type RebaseEntry = {
  status?: string;
  reason?: string;
};

export type UpdateOutcome = {
  notice: string;
  upToDate: boolean;
  error: boolean;
  shouldRefresh: boolean;
};

const normalizeProjects = (parsed: unknown): ProjectSummary[] => {
  if (!Array.isArray(parsed)) return [];
  const projects: ProjectSummary[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    if (
      typeof raw.id !== 'string' ||
      raw.id.trim().length === 0 ||
      typeof raw.name !== 'string' ||
      raw.name.trim().length === 0 ||
      typeof raw.rootPath !== 'string' ||
      raw.rootPath.trim().length === 0
    ) {
      continue;
    }
    const configJson =
      raw.configJson &&
      typeof raw.configJson === 'object' &&
      !Array.isArray(raw.configJson)
        ? (raw.configJson as Record<string, unknown>)
        : null;
    const remoteUrl =
      typeof raw.remoteUrl === 'string' && raw.remoteUrl.trim().length > 0
        ? raw.remoteUrl.trim()
        : configJson &&
            typeof configJson.remoteUrl === 'string' &&
            configJson.remoteUrl.trim().length > 0
          ? configJson.remoteUrl.trim()
          : configJson &&
              typeof configJson.gitRemote === 'string' &&
              configJson.gitRemote.trim().length > 0
            ? configJson.gitRemote.trim()
            : null;
    projects.push({
      id: raw.id.trim(),
      name: raw.name.trim(),
      adapter:
        typeof raw.adapter === 'string' && raw.adapter.trim().length > 0
          ? raw.adapter.trim()
          : 'git-forge',
      rootPath: raw.rootPath.trim(),
      maxCells:
        typeof raw.maxCells === 'number' &&
        Number.isFinite(raw.maxCells) &&
        raw.maxCells >= 1
          ? Math.floor(raw.maxCells)
          : 1,
      ...(remoteUrl !== null ? { remoteUrl } : {}),
      ...(configJson !== null ? { configJson } : {}),
    });
  }
  return projects;
};

const normalizeActivityEvents = (parsed: unknown): ActivityEvent[] => {
  if (!Array.isArray(parsed)) return [];
  const events: ActivityEvent[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    if (
      typeof raw.timestamp !== 'string' ||
      typeof raw.kind !== 'string' ||
      typeof raw.cellId !== 'string'
    ) {
      continue;
    }
    events.push({
      timestamp: raw.timestamp,
      kind: raw.kind,
      ...(typeof raw.orderSlug === 'string'
        ? { orderSlug: raw.orderSlug }
        : {}),
      cellId: raw.cellId,
      ...(typeof raw.stationId === 'string'
        ? { stationId: raw.stationId }
        : {}),
      summary: typeof raw.summary === 'string' ? raw.summary : raw.kind,
    });
  }
  return events;
};

const normalizeInboxData = (parsed: unknown): InboxData | null => {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const raw = parsed as Record<string, unknown>;
  const lines = Array.isArray(raw.lines)
    ? raw.lines.filter((line): line is string => typeof line === 'string')
    : undefined;
  const issues: InboxIssue[] = [];
  if (Array.isArray(raw.issues)) {
    for (const item of raw.issues) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const entry = item as Record<string, unknown>;
      if (
        typeof entry.issueNumber !== 'number' ||
        !Number.isSafeInteger(entry.issueNumber) ||
        entry.issueNumber < 1 ||
        typeof entry.state !== 'string'
      ) {
        continue;
      }
      issues.push({
        issueNumber: entry.issueNumber,
        issueUrl:
          typeof entry.issueUrl === 'string' && entry.issueUrl.length > 0
            ? entry.issueUrl
            : null,
        slug:
          typeof entry.slug === 'string' && entry.slug.length > 0
            ? entry.slug
            : String(entry.issueNumber),
        state: entry.state,
        ...(typeof entry.title === 'string' ? { title: entry.title } : {}),
        ...(typeof entry.line === 'string' ? { line: entry.line } : {}),
        ...(typeof entry.priority === 'string'
          ? { priority: entry.priority }
          : {}),
        ...(typeof entry.parentSlug === 'string'
          ? { parentSlug: entry.parentSlug }
          : {}),
        ...(typeof entry.planId === 'string' && entry.planId.trim().length > 0
          ? { planId: entry.planId.trim() }
          : {}),
        ...(normalizeHost(
          typeof entry.host === 'string' ? entry.host : null,
        ) !== null
          ? {
              host: normalizeHost(
                typeof entry.host === 'string' ? entry.host : null,
              ),
            }
          : {}),
        ...(typeof entry.statusLabel === 'string'
          ? { status: entry.statusLabel }
          : typeof entry.status === 'string'
            ? { status: entry.status }
            : {}),
        ...(typeof entry.error === 'string' ? { error: entry.error } : {}),
        ...(typeof entry.body === 'string' ? { body: entry.body } : {}),
      });
    }
  }
  return {
    ...(typeof raw.daemonRunning === 'boolean'
      ? { daemonRunning: raw.daemonRunning }
      : {}),
    ...(typeof raw.label === 'string' ? { label: raw.label } : {}),
    ...(lines !== undefined ? { lines } : {}),
    issues,
  };
};

const firstString = (...values: unknown[]): string | null => {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
};

export const parseJson = <T = unknown>(text: string): T | null => {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
};

export const errorOutputOf = (
  stdout: string,
  stderr: string,
  fallback: string,
): string => {
  const msg = `${stderr}${stdout}`.trim();
  return msg || fallback;
};

export const parseOrderDetail = (stdout: string): OrderDetail | null =>
  parseJson<OrderDetail>(stdout);

export const parseChecksMap = (
  stdout: string,
): Record<string, CheckRow> | null => {
  const rows = parseJson<CheckRow[]>(stdout);
  if (!Array.isArray(rows)) return null;
  const map: Record<string, CheckRow> = {};
  for (const row of rows) {
    if (row?.slug) map[row.slug] = row;
  }
  return map;
};

export const parsePrView = (stdout: string): PrViewData | null => {
  const parsed = parseJson<PrViewData>(stdout);
  return parsed?.pr ? parsed : null;
};

export const parseFirstRebaseEntry = (stdout: string): RebaseEntry | null => {
  const parsed = parseJson<{ entries?: RebaseEntry[] }>(stdout);
  return Array.isArray(parsed?.entries) ? (parsed.entries[0] ?? null) : null;
};

export const parseCreatedOrder = (
  stdout: string,
): CreatedOrderResult | null => {
  const parsed = parseJson<unknown>(stdout);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const raw = parsed as Record<string, unknown>;
  const slug =
    typeof raw.slug === 'string' && raw.slug.length > 0 ? raw.slug : null;
  const issueNumber =
    typeof raw.issueNumber === 'number' &&
    Number.isSafeInteger(raw.issueNumber) &&
    raw.issueNumber > 0
      ? raw.issueNumber
      : null;
  const issueUrl =
    typeof raw.issueUrl === 'string' && raw.issueUrl.length > 0
      ? raw.issueUrl
      : null;
  if (slug === null && issueNumber === null) return null;
  return {
    issueNumber,
    issueUrl,
    slug: slug ?? `#${issueNumber}`,
  };
};

export const parseSyncUpdatedCount = (stdout: string): number => {
  const parsed = parseJson<{ updated?: unknown[] }>(stdout);
  return Array.isArray(parsed?.updated) ? parsed.updated.length : 0;
};

export const parseInbox = (stdout: string): InboxData | null =>
  normalizeInboxData(parseJson<unknown>(stdout));

export const parseOpenPrs = (stdout: string): OpenPrItem[] | null => {
  const parsed = parseJson<unknown>(stdout);
  if (!Array.isArray(parsed)) return null;
  const items: OpenPrItem[] = [];
  for (const raw of parsed) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    if (
      typeof entry.number !== 'number' ||
      !Number.isSafeInteger(entry.number) ||
      entry.number < 1 ||
      typeof entry.title !== 'string' ||
      typeof entry.state !== 'string'
    ) {
      continue;
    }
    items.push({
      number: entry.number,
      url:
        typeof entry.url === 'string' && entry.url.length > 0
          ? entry.url
          : null,
      title: entry.title,
      state: entry.state,
      isDraft: entry.isDraft === true,
      mergeable:
        typeof entry.mergeable === 'string' ? entry.mergeable : 'unknown',
      headBranch:
        typeof entry.headBranch === 'string' && entry.headBranch.length > 0
          ? entry.headBranch
          : null,
      baseBranch:
        typeof entry.baseBranch === 'string' && entry.baseBranch.length > 0
          ? entry.baseBranch
          : null,
      updatedAt:
        typeof entry.updatedAt === 'string' && entry.updatedAt.length > 0
          ? entry.updatedAt
          : null,
      orderSlug:
        typeof entry.orderSlug === 'string' && entry.orderSlug.length > 0
          ? entry.orderSlug
          : null,
      orderStatus:
        typeof entry.orderStatus === 'string' && entry.orderStatus.length > 0
          ? entry.orderStatus
          : null,
    });
  }
  return items;
};

export const parseServerHost = (stdout: string): string | null => {
  const parsed = parseJson<{ host?: unknown }>(stdout);
  if (!parsed || typeof parsed !== 'object') return null;
  return normalizeHost(typeof parsed.host === 'string' ? parsed.host : null);
};

export const parseUpdateOutcome = (
  label: string,
  code: number,
  stdout: string,
  stderr: string,
): UpdateOutcome => {
  const stderrText = stderr.trim();
  const stdoutText = stdout.trim();
  const parsed = parseJson<Record<string, unknown>>(stdoutText);
  const rawObj =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed
      : null;
  if (code !== 0) {
    const jsonErr = rawObj ? firstString(rawObj.error, rawObj.message) : null;
    const message =
      jsonErr ?? errorOutputOf(stdout, stderr, `Update failed (exit ${code})`);
    return {
      notice: message,
      upToDate: false,
      error: true,
      shouldRefresh: PARTIAL_UPDATE_RE.test(message),
    };
  }
  if (rawObj) {
    const status = firstString(rawObj.status);
    const version = firstString(rawObj.latest, rawObj.version, rawObj.current);
    const detail = firstString(rawObj.warning, rawObj.message);
    if (
      status === 'up_to_date' ||
      rawObj.updated === false ||
      rawObj.updateAvailable === false
    ) {
      return {
        notice: version
          ? `${label} already up to date (${version})`
          : `${label} already up to date`,
        upToDate: true,
        error: false,
        shouldRefresh: true,
      };
    }
    if (status === 'busy' || status === 'refused') {
      const message =
        firstString(rawObj.error, rawObj.message) ??
        `${label}: update refused (${status})`;
      return {
        notice: message,
        upToDate: false,
        error: true,
        shouldRefresh: false,
      };
    }
    const base = version
      ? `${label} updated to ${version}`
      : `${label} updated`;
    const suffix = detail ?? (stderrText || null);
    return {
      notice: suffix ? `${base} (${suffix})` : base,
      upToDate: false,
      error: false,
      shouldRefresh: true,
    };
  }
  const upToDateMatch = ALREADY_UP_TO_DATE_RE.exec(stdoutText);
  if (upToDateMatch) {
    const version = upToDateMatch[1]?.trim();
    return {
      notice: version
        ? `${label} already up to date (${version})`
        : `${label} already up to date`,
      upToDate: true,
      error: false,
      shouldRefresh: true,
    };
  }
  const updatedMatch = UPDATED_TO_RE.exec(stdoutText);
  if (updatedMatch) {
    const version = updatedMatch[1]?.trim();
    const base = version
      ? `${label} updated to ${version}`
      : `${label} updated`;
    return {
      notice: stderrText ? `${base} (${stderrText})` : base,
      upToDate: false,
      error: false,
      shouldRefresh: true,
    };
  }
  const summary = stdoutText.split(/\r?\n/)[0]?.trim() || `${label} updated`;
  return {
    notice: stderrText ? `${summary} (${stderrText})` : summary,
    upToDate: false,
    error: false,
    shouldRefresh: true,
  };
};

export const parseSnapshot = (stdout: string): SnapshotResult | null => {
  const parsed = parseJson<unknown>(stdout);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const raw = parsed as Record<string, unknown>;
  if (typeof raw.seq !== 'number' || !Number.isFinite(raw.seq)) {
    return null;
  }
  if (raw.unchanged === true) {
    return { unchanged: true, seq: raw.seq };
  }
  const rawHealth =
    raw.health && typeof raw.health === 'object' && !Array.isArray(raw.health)
      ? (raw.health as Record<string, unknown>)
      : null;
  const queue: QueueData | null =
    raw.queue && typeof raw.queue === 'object' && !Array.isArray(raw.queue)
      ? (raw.queue as QueueData)
      : rawHealth && Array.isArray(raw.orders)
        ? {
            desired:
              typeof rawHealth.desired === 'number' ? rawHealth.desired : 0,
            cells: Array.isArray(rawHealth.cells)
              ? (rawHealth.cells as QueueData['cells'])
              : [],
            orders: raw.orders as QueueData['orders'],
          }
        : null;
  if (!queue) {
    return null;
  }
  const inbox = normalizeInboxData(raw.inbox);
  const stats =
    raw.stats && typeof raw.stats === 'object' && !Array.isArray(raw.stats)
      ? (raw.stats as StatsData)
      : null;
  const incidents = Array.isArray(raw.incidents)
    ? (raw.incidents as IncidentItem[])
    : [];
  const version =
    typeof raw.version === 'string' && raw.version.trim().length > 0
      ? raw.version.trim()
      : typeof rawHealth?.version === 'string' &&
          rawHealth.version.trim().length > 0
        ? rawHealth.version.trim()
        : null;
  const host = normalizeHost(
    typeof raw.host === 'string'
      ? raw.host
      : typeof rawHealth?.host === 'string'
        ? rawHealth.host
        : null,
  );
  const projects = normalizeProjects(raw.projects);
  return {
    unchanged: false,
    version,
    ...(host !== null ? { host } : {}),
    ...(projects.length > 0 ? { projects } : {}),
    seq: raw.seq,
    queue,
    inbox,
    incidents,
    stats,
    activity: normalizeActivityEvents(raw.activity),
  };
};
