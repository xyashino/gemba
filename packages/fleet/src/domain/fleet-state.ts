import type { FactoryEvent } from '@repo/contracts/events.contract';
import type { StatsBody } from '@repo/contracts/factory.contract';
import type { Incident } from '@repo/contracts/incidents.contract';
import type { WaitingOn, WorkOrder } from '@repo/contracts/orders.contract';
import type { Project } from '@repo/contracts/projects.contract';
import type {
  ForgeCheckState,
  ForgeCheckSummary,
  ForgeInboxIssue,
  ForgeOpenPr,
} from '../ports/forge-control.port.ts';
import type {
  WorkerConnectionStatus,
  WorkerTarget,
} from '../ports/worker-transport.port.ts';
import {
  normalizeRepoKey,
  orderCanonicalKey,
  prCanonicalKey,
  resolveCanonicalOrderKey,
} from './canonical-key.ts';

const STATUS_RANK: Record<string, number> = {
  running: 4,
  blocked: 3,
  queued: 2,
  delivered: 1,
  merged: 0,
  closed: 0,
  cancelled: 0,
};

const HISTORY_STATUSES = new Set(['merged', 'closed', 'cancelled']);
const REMOTE_URL_KEYS = [
  'remoteUrl',
  'gitRemote',
  'originUrl',
  'repoUrl',
] as const;

export type WorkerProject = Project & {
  remoteUrl?: string | null;
};

export type WorkerOrder = WorkOrder & {
  waitingOn?: WaitingOn;
  host?: string | null;
};

export type WorkerCellSummary = {
  cellId: string;
  pid: number;
  state: 'idle' | 'running' | 'draining';
  jobId: string | null;
  startedAt: string;
};

export type WorkerNodeState = {
  target: WorkerTarget;
  connection: WorkerConnectionStatus;
  host: string | null;
  version: string | null;
  projects: readonly WorkerProject[];
  orders: readonly WorkerOrder[];
  incidents: readonly Incident[];
  cells: readonly WorkerCellSummary[];
  desiredCells: number;
  crashLoop: boolean;
  stats: StatsBody | null;
  activity: readonly FactoryEvent[];
  lastEventSeq: number;
  error: string | null;
};

export type RepoForgeState = {
  repoKey: string;
  inbox: readonly ForgeInboxIssue[];
  openPrs: readonly ForgeOpenPr[];
  openPrsLoaded: boolean;
  checksBySlug: Readonly<Record<string, ForgeCheckSummary>>;
  lastSyncedAt: string | null;
  error: string | null;
};

export type FleetOrderItem = {
  canonicalKey: string;
  repoKey: string;
  slug: string;
  title: string;
  status:
    | 'queued'
    | 'running'
    | 'blocked'
    | 'delivered'
    | 'merged'
    | 'closed'
    | 'cancelled';
  machineId: string | null;
  machineLabel: string | null;
  host: string | null;
  projectId: string | null;
  line: string | null;
  priority: string | null;
  issueNumber: number | null;
  issueUrl: string | null;
  prNumber: number | null;
  prUrl: string | null;
  prOutcome: 'open' | 'merged' | 'closed' | null;
  isDraft: boolean;
  mergeable: 'mergeable' | 'conflicting' | 'unknown' | null;
  checkState: ForgeCheckState | null;
  waitingOn: WaitingOn;
  isExternalPr: boolean;
  updatedAt: string | null;
};

export type StaleDeliveredOrder = {
  machineId: string;
  projectId: string;
  slug: string;
  prNumber: number;
  repoKey: string;
};

export type FleetBoardColumns = {
  queued: readonly FleetOrderItem[];
  running: readonly FleetOrderItem[];
  blocked: readonly FleetOrderItem[];
  delivered: readonly FleetOrderItem[];
};

export type FleetBoardProjection = {
  awaiting: readonly ForgeInboxIssue[];
  columns: FleetBoardColumns;
  history: readonly FleetOrderItem[];
  staleDelivered: readonly StaleDeliveredOrder[];
};

export type FleetState = {
  workers: Record<string, WorkerNodeState>;
  forgeByRepo: Record<string, RepoForgeState>;
  board: FleetBoardProjection;
};

export type BuildFleetBoardOptions = {
  includeExternalPrs?: boolean;
};

export type FleetBoardFilter = {
  machineId: string | 'all';
  repoKey: string | 'all';
};

type CandidateItem = {
  item: FleetOrderItem;
  matchesClaimHost: boolean;
  statusRank: number;
};

const normalizeHost = (raw: string | null | undefined): string | null => {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
};

const extractRemoteUrl = (project: WorkerProject): string | null => {
  if (typeof project.remoteUrl === 'string' && project.remoteUrl.trim()) {
    return project.remoteUrl.trim();
  }
  const cfg = project.configJson;
  if (!cfg || typeof cfg !== 'object') return null;
  for (const key of REMOTE_URL_KEYS) {
    const val = cfg[key];
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  }
  return null;
};

const isPreferredCandidate = (
  next: CandidateItem,
  current: CandidateItem,
): boolean => {
  if (next.matchesClaimHost !== current.matchesClaimHost) {
    return next.matchesClaimHost;
  }
  if (next.statusRank !== current.statusRank) {
    return next.statusRank > current.statusRank;
  }
  const nextUpdated = next.item.updatedAt ?? '';
  const currentUpdated = current.item.updatedAt ?? '';
  return nextUpdated > currentUpdated;
};

const upsertCandidate = (
  map: Map<string, CandidateItem>,
  candidate: CandidateItem,
): void => {
  const existing = map.get(candidate.item.canonicalKey);
  if (!existing || isPreferredCandidate(candidate, existing)) {
    map.set(candidate.item.canonicalKey, candidate);
  }
};

const matchesClaimHost = (
  workerHost: string | null,
  claimHost: string | null,
): boolean => {
  const normWorker = normalizeHost(workerHost);
  const normClaim = normalizeHost(claimHost);
  if (normWorker === null || normClaim === null) return false;
  return normWorker === normClaim;
};

const buildInboxClaimHostIndex = (
  forgeByRepo: Record<string, RepoForgeState>,
): {
  byIssue: Map<string, string>;
  bySlug: Map<string, string>;
} => {
  const byIssue = new Map<string, string>();
  const bySlug = new Map<string, string>();
  for (const repoState of Object.values(forgeByRepo)) {
    for (const issue of repoState.inbox) {
      const host = normalizeHost(issue.host);
      if (!host) continue;
      byIssue.set(`${repoState.repoKey}#issue:${issue.issueNumber}`, host);
      if (issue.slug) {
        bySlug.set(`${repoState.repoKey}#slug:${issue.slug}`, host);
      }
    }
  }
  return { byIssue, bySlug };
};

const checkStateFor = (
  forgeState: RepoForgeState | undefined,
  slug: string,
  prNumber: number | null,
): ForgeCheckState | null => {
  if (!forgeState) return null;
  const direct = forgeState.checksBySlug[slug];
  if (direct) return direct.state;
  if (prNumber !== null) {
    for (const summary of Object.values(forgeState.checksBySlug)) {
      if (summary.prNumber === prNumber) return summary.state;
    }
  }
  return null;
};

const matchesRepo = (
  itemRepoKey: string,
  filterRepoKey: string | 'all',
): boolean => filterRepoKey === 'all' || itemRepoKey === filterRepoKey;

const matchesMachine = (
  itemMachineId: string | null,
  filterMachineId: string | 'all',
): boolean => filterMachineId === 'all' || itemMachineId === filterMachineId;

export const resolveProjectRepoKey = (project: WorkerProject): string | null =>
  normalizeRepoKey(extractRemoteUrl(project), project.name);

export const createEmptyRepoForgeState = (repoKey: string): RepoForgeState => ({
  repoKey,
  inbox: [],
  openPrs: [],
  openPrsLoaded: false,
  checksBySlug: {},
  lastSyncedAt: null,
  error: null,
});

export const createEmptyFleetBoard = (): FleetBoardProjection => ({
  awaiting: [],
  columns: {
    queued: [],
    running: [],
    blocked: [],
    delivered: [],
  },
  history: [],
  staleDelivered: [],
});

export const createEmptyFleetState = (): FleetState => ({
  workers: {},
  forgeByRepo: {},
  board: createEmptyFleetBoard(),
});

export const createWorkerNodeState = (
  target: WorkerTarget,
  connection: WorkerConnectionStatus = { state: 'disconnected' },
): WorkerNodeState => ({
  target,
  connection,
  host: null,
  version: null,
  projects: [],
  orders: [],
  incidents: [],
  cells: [],
  desiredCells: 0,
  crashLoop: false,
  stats: null,
  activity: [],
  lastEventSeq: 0,
  error: null,
});

export const buildFleetBoard = (
  workers: Record<string, WorkerNodeState>,
  forgeByRepo: Record<string, RepoForgeState>,
  options?: BuildFleetBoardOptions,
): FleetBoardProjection => {
  const includeExternalPrs = options?.includeExternalPrs ?? false;
  const claimHosts = buildInboxClaimHostIndex(forgeByRepo);

  const openPrNumbersByRepo = new Map<string, Set<number>>();
  for (const [repoKey, repoForge] of Object.entries(forgeByRepo)) {
    if (!repoForge.openPrsLoaded) continue;
    const openSet = new Set<number>();
    for (const pr of repoForge.openPrs) {
      if (pr.state === 'open') {
        openSet.add(pr.number);
      }
    }
    openPrNumbersByRepo.set(repoKey, openSet);
  }

  const awaiting: ForgeInboxIssue[] = [];
  for (const repoForge of Object.values(forgeByRepo)) {
    for (const issue of repoForge.inbox) {
      const status = issue.status?.toLowerCase() ?? null;
      if (
        status === null ||
        status === 'awaiting' ||
        status === 'open' ||
        status === ''
      ) {
        awaiting.push(issue);
      }
    }
  }

  const activeCandidates = new Map<string, CandidateItem>();
  const deliveredCandidates = new Map<string, CandidateItem>();
  const historyCandidates = new Map<string, CandidateItem>();
  const workerOrdersByPr = new Map<string, FleetOrderItem>();
  const workerOrdersBySlug = new Map<string, FleetOrderItem>();
  const staleDeliveredMap = new Map<string, StaleDeliveredOrder>();

  for (const worker of Object.values(workers)) {
    const projectRepoById = new Map<string, string>();
    for (const project of worker.projects) {
      const key = resolveProjectRepoKey(project);
      if (key !== null) {
        projectRepoById.set(project.id, key);
      }
    }

    for (const order of worker.orders) {
      const repoKey =
        projectRepoById.get(order.projectId) ??
        normalizeRepoKey(null, order.projectId) ??
        `local:${order.projectId}`;
      const repoForge = forgeByRepo[repoKey];
      const canonicalKey = resolveCanonicalOrderKey({
        repoKey,
        prNumber: order.prNumber,
        issueNumber: order.issueNumber,
        slug: order.slug,
      });
      const claimHost =
        (order.issueNumber !== null
          ? claimHosts.byIssue.get(`${repoKey}#issue:${order.issueNumber}`)
          : undefined) ??
        claimHosts.bySlug.get(`${repoKey}#slug:${order.slug}`) ??
        normalizeHost(order.host);

      const item: FleetOrderItem = {
        canonicalKey,
        repoKey,
        slug: order.slug,
        title: order.title,
        status: order.status,
        machineId: worker.target.machineId,
        machineLabel: worker.target.label,
        host: worker.host ?? normalizeHost(order.host),
        projectId: order.projectId,
        line: order.line,
        priority: order.priority,
        issueNumber: order.issueNumber,
        issueUrl: order.issueUrl,
        prNumber: order.prNumber,
        prUrl: order.prUrl,
        prOutcome: order.prOutcome,
        isDraft: false,
        mergeable: null,
        checkState: checkStateFor(repoForge, order.slug, order.prNumber),
        waitingOn: order.waitingOn ?? null,
        isExternalPr: false,
        updatedAt: order.updatedAt,
      };

      const candidate: CandidateItem = {
        item,
        matchesClaimHost: matchesClaimHost(worker.host, claimHost),
        statusRank: STATUS_RANK[order.status] ?? 0,
      };

      if (order.prNumber !== null && order.prNumber > 0) {
        const prKey = prCanonicalKey(repoKey, order.prNumber);
        if (!workerOrdersByPr.has(prKey)) {
          workerOrdersByPr.set(prKey, item);
        }
      }
      const slugKey = orderCanonicalKey(repoKey, order.slug);
      if (!workerOrdersBySlug.has(slugKey)) {
        workerOrdersBySlug.set(slugKey, item);
      }

      if (HISTORY_STATUSES.has(order.status)) {
        upsertCandidate(historyCandidates, candidate);
        continue;
      }

      if (order.status === 'delivered') {
        const openSet = openPrNumbersByRepo.get(repoKey);
        if (openSet !== undefined) {
          if (order.prNumber !== null && !openSet.has(order.prNumber)) {
            const staleKey = `${worker.target.machineId}:${order.projectId}:${order.slug}:${order.prNumber}`;
            staleDeliveredMap.set(staleKey, {
              machineId: worker.target.machineId,
              projectId: order.projectId,
              slug: order.slug,
              prNumber: order.prNumber,
              repoKey,
            });
          }
          continue;
        }
        if (order.prOutcome === 'merged' || order.prOutcome === 'closed') {
          continue;
        }
        upsertCandidate(deliveredCandidates, candidate);
        continue;
      }

      upsertCandidate(activeCandidates, candidate);
    }
  }

  for (const [repoKey, repoForge] of Object.entries(forgeByRepo)) {
    if (!repoForge.openPrsLoaded) continue;
    for (const pr of repoForge.openPrs) {
      if (pr.state !== 'open') continue;
      const prKey = prCanonicalKey(repoKey, pr.number);
      const matched =
        workerOrdersByPr.get(prKey) ??
        (pr.orderSlug
          ? workerOrdersBySlug.get(orderCanonicalKey(repoKey, pr.orderSlug))
          : undefined);
      const isExternalPr = !pr.orderSlug && matched === undefined;
      if (isExternalPr && !includeExternalPrs) continue;

      const slug = matched?.slug ?? pr.orderSlug ?? `pr-${pr.number}`;
      const item: FleetOrderItem = {
        canonicalKey: prKey,
        repoKey,
        slug,
        title: matched?.title ?? pr.title,
        status: 'delivered',
        machineId: matched?.machineId ?? null,
        machineLabel: matched?.machineLabel ?? null,
        host: matched?.host ?? null,
        projectId: matched?.projectId ?? null,
        line: matched?.line ?? null,
        priority: matched?.priority ?? null,
        issueNumber: matched?.issueNumber ?? null,
        issueUrl: matched?.issueUrl ?? null,
        prNumber: pr.number,
        prUrl: pr.url,
        prOutcome: 'open',
        isDraft: pr.isDraft,
        mergeable: pr.mergeable,
        checkState: checkStateFor(repoForge, slug, pr.number),
        waitingOn: null,
        isExternalPr,
        updatedAt: pr.updatedAt,
      };
      upsertCandidate(deliveredCandidates, {
        item,
        matchesClaimHost: matched !== undefined,
        statusRank: STATUS_RANK.delivered ?? 1,
      });
    }
  }

  const queued: FleetOrderItem[] = [];
  const running: FleetOrderItem[] = [];
  const blocked: FleetOrderItem[] = [];
  for (const candidate of activeCandidates.values()) {
    const item = candidate.item;
    if (deliveredCandidates.has(item.canonicalKey)) continue;
    if (item.status === 'queued') queued.push(item);
    else if (item.status === 'running') running.push(item);
    else if (item.status === 'blocked') blocked.push(item);
  }

  const delivered = Array.from(deliveredCandidates.values()).map(
    (entry) => entry.item,
  );
  const history: FleetOrderItem[] = [];
  for (const candidate of historyCandidates.values()) {
    if (
      activeCandidates.has(candidate.item.canonicalKey) ||
      deliveredCandidates.has(candidate.item.canonicalKey)
    ) {
      continue;
    }
    history.push(candidate.item);
  }

  return {
    awaiting,
    columns: {
      queued,
      running,
      blocked,
      delivered,
    },
    history,
    staleDelivered: Array.from(staleDeliveredMap.values()),
  };
};

export const reduceFleetState = (
  state: FleetState,
  options?: BuildFleetBoardOptions,
): FleetState => ({
  workers: state.workers,
  forgeByRepo: state.forgeByRepo,
  board: buildFleetBoard(state.workers, state.forgeByRepo, options),
});

export const filterFleetBoard = (
  board: FleetBoardProjection,
  filter: FleetBoardFilter,
): FleetBoardProjection => {
  const keepOrder = (item: FleetOrderItem): boolean =>
    matchesRepo(item.repoKey, filter.repoKey) &&
    matchesMachine(item.machineId, filter.machineId);

  const awaiting = board.awaiting.filter((issue) => {
    if (!matchesRepo(issue.repoKey, filter.repoKey)) return false;
    return filter.machineId === 'all';
  });

  return {
    awaiting,
    columns: {
      queued: board.columns.queued.filter(keepOrder),
      running: board.columns.running.filter(keepOrder),
      blocked: board.columns.blocked.filter(keepOrder),
      delivered: board.columns.delivered.filter(keepOrder),
    },
    history: board.history.filter(keepOrder),
    staleDelivered: board.staleDelivered.filter(
      (entry) =>
        matchesRepo(entry.repoKey, filter.repoKey) &&
        matchesMachine(entry.machineId, filter.machineId),
    ),
  };
};
