import type { StatsBody } from '@repo/contracts/factory.contract';
import { listIncidentsContract } from '@repo/contracts/incidents.contract';
import type { Incident } from '@repo/contracts/incidents.contract';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError, repoRootOf, versionTextOf } from '../context.ts';
import { requireDaemon } from '../daemon-link.ts';
import type { Health } from '../daemon-link.ts';
import { allOrders } from '../services/factory-queries.ts';
import type { OrderSummary } from '../services/factory-queries.ts';
import { readInboxResult, selectQueueOrders } from './orders.ts';
import type { InboxResult } from './orders.ts';
import { fetchStats } from './stats.ts';
import {
  DEFAULT_SNAPSHOT_LIMIT,
  MAX_SNAPSHOT_LIMIT,
  readActivityEvents,
} from './watch-full.ts';
import type { ActivityEvent } from './watch-full.ts';

const NON_NEGATIVE_INT_RE = /^\d+$/;

export type SnapshotOptions = {
  sinceSeq?: string;
  statsSince?: string;
  activityLimit?: string;
  json: boolean;
};

export type SnapshotHealth = Pick<
  Health,
  'repoRoot' | 'pid' | 'desired' | 'crashLoop' | 'cells'
>;

export type SnapshotQueue = {
  desired: number;
  cells: Health['cells'];
  orders: OrderSummary[];
};

export type SnapshotPayload = {
  version: string;
  seq: number;
  health: SnapshotHealth;
  queue: SnapshotQueue;
  inbox: InboxResult | null;
  incidents: Incident[];
  stats: StatsBody;
  activity: ActivityEvent[];
};

const parseSinceSeq = (raw: string | undefined): number | undefined => {
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  if (!NON_NEGATIVE_INT_RE.test(raw) || !Number.isSafeInteger(parsed)) {
    throw new CliError(
      `invalid --since-seq value "${raw}": expected a non-negative integer`,
    );
  }
  return parsed;
};

const parseActivityLimit = (raw: string | undefined): number => {
  if (raw === undefined) return DEFAULT_SNAPSHOT_LIMIT;
  const parsed = Number(raw);
  if (
    !NON_NEGATIVE_INT_RE.test(raw) ||
    !Number.isSafeInteger(parsed) ||
    parsed < 1 ||
    parsed > MAX_SNAPSHOT_LIMIT
  ) {
    throw new CliError(
      `invalid --activity-limit value "${raw}": expected an integer between 1 and ${MAX_SNAPSHOT_LIMIT}`,
    );
  }
  return parsed;
};

export const runSnapshot = async (
  deps: CliDeps,
  options: SnapshotOptions,
): Promise<number> => {
  const sinceSeq = parseSinceSeq(options.sinceSeq);
  const activityLimit = parseActivityLimit(options.activityLimit);
  const { api, health } = await requireDaemon(deps);

  if (sinceSeq !== undefined && sinceSeq === health.eventSeq) {
    deps.out(
      options.json
        ? JSON.stringify({ unchanged: true, seq: health.eventSeq })
        : `unchanged (seq ${health.eventSeq})`,
    );
    return EXIT.ok;
  }

  const [rawOrders, incidentsReply, stats, activity] = await Promise.all([
    allOrders(api),
    api
      .request('GET', '/incidents?limit=100&openOnly=true')
      .then((reply) => listIncidentsContract.out[200].parse(reply)),
    fetchStats(api, { since: options.statsSince }),
    repoRootOf(deps)
      .then((root) => readActivityEvents(root, {}, activityLimit))
      .catch(() => [] as ActivityEvent[]),
  ]);

  const orders = selectQueueOrders(rawOrders, null);
  const knownSlugs = new Set(rawOrders.map((order) => order.slug));
  const inbox = await readInboxResult(deps, knownSlugs, true).catch(() => null);

  const payload: SnapshotPayload = {
    version: versionTextOf(deps),
    seq: health.eventSeq,
    health: {
      repoRoot: health.repoRoot,
      pid: health.pid,
      desired: health.desired,
      crashLoop: health.crashLoop,
      cells: health.cells,
    },
    queue: {
      desired: health.desired,
      cells: health.cells,
      orders,
    },
    inbox,
    incidents: incidentsReply.items,
    stats,
    activity,
  };

  deps.out(
    options.json
      ? JSON.stringify(payload)
      : [
          `seq ${payload.seq}  version ${payload.version}`,
          `cells ${payload.health.cells.length}/${payload.health.desired}  orders ${payload.queue.orders.length}  incidents ${payload.incidents.length}  activity ${payload.activity.length}`,
        ].join('\n'),
  );
  return EXIT.ok;
};
