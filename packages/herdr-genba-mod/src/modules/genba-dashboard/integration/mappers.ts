import type {
  CheckRow,
  DoctorCheck,
  DoctorCheckLevel,
  DoctorReport,
  InboxData,
  IncidentItem,
  OrderDetail,
  PrViewData,
  QueueData,
  StatsData,
} from '../domain/models.ts';

const DOCTOR_LEVELS = new Set<string>(['ok', 'warn', 'fail']);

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

export const parseDoctorReport = (stdout: string): DoctorReport | null => {
  const parsed = parseJson<unknown>(stdout);
  if (!Array.isArray(parsed)) return null;
  const checks: DoctorCheck[] = [];
  let okCount = 0;
  let warnCount = 0;
  let failCount = 0;
  for (const item of parsed) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof (item as Record<string, unknown>).name !== 'string' ||
      typeof (item as Record<string, unknown>).detail !== 'string' ||
      typeof (item as Record<string, unknown>).level !== 'string' ||
      !DOCTOR_LEVELS.has((item as Record<string, unknown>).level as string)
    ) {
      return null;
    }
    const level = (item as Record<string, unknown>).level as DoctorCheckLevel;
    checks.push({
      level,
      name: (item as Record<string, unknown>).name as string,
      detail: (item as Record<string, unknown>).detail as string,
    });
    if (level === 'ok') okCount += 1;
    else if (level === 'warn') warnCount += 1;
    else failCount += 1;
  }
  return { checks, okCount, warnCount, failCount };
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

export const parseCreatedSlug = (stdout: string): string | null => {
  const parsed = parseJson<{ slug?: string }>(stdout);
  return typeof parsed?.slug === 'string' && parsed.slug.length > 0
    ? parsed.slug
    : null;
};
