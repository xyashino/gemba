import type {
  ActivityEvent,
  CheckRow,
  InboxData,
  IncidentItem,
  OrderDetail,
  PrViewData,
  QueueData,
  StatsData,
} from '../domain/models.ts';

export type RebaseEntry = {
  status?: string;
  reason?: string;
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

export const parseActivityEvents = (stdout: string): ActivityEvent[] => {
  const parsed = parseJson<unknown>(stdout);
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
