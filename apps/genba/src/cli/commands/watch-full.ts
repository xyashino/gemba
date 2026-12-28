import { isCellId } from '@repo/line/cells';
import { renderEntry, renderHeader } from '@repo/line/timeline';
import type { TimelineFilter } from '@repo/line/timeline';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError, isTtyOf, onSignalOf, repoRootOf } from '../context.ts';
import { timelineReader } from '../services/timeline-reader.ts';

const POLL_MS = 500;
const CLEAR_SCREEN = '\x1b[2J\x1b[3J\x1b[H';
export const DEFAULT_SNAPSHOT_LIMIT = 50;
export const MAX_SNAPSHOT_LIMIT = 500;

export type WatchFullOptions = {
  clear?: boolean;
};

export type WatchSnapshotOptions = {
  json?: boolean;
  limit?: string;
};

export type ActivityEvent = {
  timestamp: string;
  kind: string;
  orderSlug?: string;
  cellId: string;
  stationId?: string;
  summary: string;
};

const parseLimit = (raw: string | undefined): number => {
  if (raw === undefined) return DEFAULT_SNAPSHOT_LIMIT;
  if (!/^\d+$/.test(raw)) {
    throw new CliError(
      `--limit must be a positive integer (1-${MAX_SNAPSHOT_LIMIT}), found "${raw}"`,
    );
  }
  const value = Number(raw);
  if (value < 1 || value > MAX_SNAPSHOT_LIMIT) {
    throw new CliError(
      `--limit must be between 1 and ${MAX_SNAPSHOT_LIMIT}, found "${raw}"`,
    );
  }
  return value;
};

export const readActivityEvents = async (
  root: string,
  filter: TimelineFilter,
  limit: number,
): Promise<ActivityEvent[]> => {
  const read = timelineReader(root, filter);
  const latest = (await read()).slice(-limit).reverse();
  return latest.map((entry) => ({
    timestamp: entry.at,
    kind: entry.action,
    ...(entry.order !== undefined ? { orderSlug: entry.order } : {}),
    cellId: entry.cell,
    ...(entry.station !== undefined ? { stationId: entry.station } : {}),
    summary: entry.detail ?? entry.action,
  }));
};

export const runWatchSnapshot = async (
  deps: CliDeps,
  filter: TimelineFilter,
  options: WatchSnapshotOptions = {},
): Promise<number> => {
  if (filter.cell !== undefined && !isCellId(filter.cell)) {
    throw new CliError(`--cell takes a name like cell_1, found ${filter.cell}`);
  }
  const limit = parseLimit(options.limit);
  const root = await repoRootOf(deps);
  if (options.json) {
    const events = await readActivityEvents(root, filter, limit);
    deps.out(JSON.stringify(events));
    return EXIT.ok;
  }
  const read = timelineReader(root, filter);
  const latest = (await read()).slice(-limit).reverse();
  const color = isTtyOf(deps);
  for (const entry of latest) deps.out(renderEntry(entry, color));
  return EXIT.ok;
};

export const runWatchFull = async (
  deps: CliDeps,
  filter: TimelineFilter,
  options: WatchFullOptions = {},
): Promise<number> => {
  if (filter.cell !== undefined && !isCellId(filter.cell)) {
    throw new CliError(`--cell takes a name like cell_1, found ${filter.cell}`);
  }
  const root = await repoRootOf(deps);
  const read = timelineReader(root, filter);
  const color = isTtyOf(deps);
  const stop = new AbortController();
  const off = onSignalOf(deps, 'SIGINT', () => stop.abort());
  if (options.clear && color) deps.out(CLEAR_SCREEN);
  deps.out(renderHeader(filter, color));
  try {
    while (!stop.signal.aborted) {
      for (const entry of await read()) deps.out(renderEntry(entry, color));
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
  } finally {
    off();
  }
  return EXIT.ok;
};
