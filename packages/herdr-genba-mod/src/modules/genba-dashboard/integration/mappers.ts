import type {
  ActivityEvent,
  CheckRow,
  CreatedOrderResult,
  EventsWaitResult,
  InboxData,
  InboxIssue,
  IncidentItem,
  OrderDetail,
  PrViewData,
  QueueData,
  SnapshotResult,
  StatsData,
  WaitedEvent,
} from '../domain/models.ts';

const UNKNOWN_CMD_RE =
  /unknown command|unrecognized command|no such command|usage:\s*genba/i;

export type RebaseEntry = {
  status?: string;
  reason?: string;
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
        ...(typeof entry.status === 'string' ? { status: entry.status } : {}),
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

export const isSnapshotUnsupported = (
  code: number,
  stdout: string,
  stderr: string,
): boolean => {
  if (code === 0) return false;
  const output = `${stderr}${stdout}`;
  if (UNKNOWN_CMD_RE.test(output)) return true;
  return code === 2;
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

export const parseQueue = (stdout: string): QueueData | null =>
  parseJson<QueueData>(stdout);

export const parseInbox = (stdout: string): InboxData | null =>
  normalizeInboxData(parseJson<unknown>(stdout));

export const parseIncidents = (stdout: string): IncidentItem[] => {
  const parsed = parseJson<IncidentItem[]>(stdout);
  return Array.isArray(parsed) ? parsed : [];
};

export const parseStats = (stdout: string): StatsData | null =>
  parseJson<StatsData>(stdout);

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

export const parseActivityEvents = (stdout: string): ActivityEvent[] =>
  normalizeActivityEvents(parseJson<unknown>(stdout));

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
  if (!raw.queue || typeof raw.queue !== 'object' || Array.isArray(raw.queue)) {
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
      : null;
  return {
    unchanged: false,
    version,
    seq: raw.seq,
    queue: raw.queue as QueueData,
    inbox,
    incidents,
    stats,
    activity: normalizeActivityEvents(raw.activity),
  };
};

export const parseEventsWait = (stdout: string): EventsWaitResult | null => {
  const parsed = parseJson<unknown>(stdout);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const raw = parsed as Record<string, unknown>;
  if (
    typeof raw.seq !== 'number' ||
    !Number.isFinite(raw.seq) ||
    typeof raw.timedOut !== 'boolean' ||
    !Array.isArray(raw.events)
  ) {
    return null;
  }
  const events: WaitedEvent[] = [];
  for (const item of raw.events) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.seq !== 'number' || !Number.isFinite(entry.seq)) continue;
    events.push({ seq: entry.seq, event: entry.event });
  }
  return {
    seq: raw.seq,
    timedOut: raw.timedOut,
    events,
  };
};
