import type {
  CheckRow,
  InboxData,
  IncidentItem,
  OrderDetail,
  PrViewData,
  QueueData,
  StatsData,
  UpdateInfo,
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

export const parseUpdateCheck = (stdout: string): UpdateInfo | null => {
  const parsed = parseJson<{
    current?: unknown;
    latest?: unknown;
    updateAvailable?: unknown;
    url?: unknown;
  }>(stdout);
  if (
    !parsed ||
    parsed.updateAvailable !== true ||
    typeof parsed.latest !== 'string' ||
    parsed.latest.length === 0
  ) {
    return null;
  }
  const current =
    typeof parsed.current === 'string' && parsed.current.length > 0
      ? parsed.current
      : null;
  const info: UpdateInfo = { current, latest: parsed.latest };
  if (typeof parsed.url === 'string' && parsed.url.length > 0) {
    info.url = parsed.url;
  }
  return info;
};
