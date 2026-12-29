import type {
  ActivityEvent,
  CheckRow,
  EventsWaitResult,
  InboxData,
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
  parseJson<InboxData>(stdout);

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

export const parseCreatedSlug = (stdout: string): string | null => {
  const parsed = parseJson<{ slug?: string }>(stdout);
  return typeof parsed?.slug === 'string' && parsed.slug.length > 0
    ? parsed.slug
    : null;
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
  const inbox =
    raw.inbox && typeof raw.inbox === 'object' && !Array.isArray(raw.inbox)
      ? (raw.inbox as InboxData)
      : null;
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
