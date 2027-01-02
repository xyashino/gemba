import type {
  ACTIVITY_FILTERS,
  HISTORY_FILTERS,
  KANBAN_COLUMNS,
  MERGE_METHODS,
  MODAL_FIELDS,
  ORDER_PRIORITIES,
  STATS_RANGES,
  STATUS_FILTERS,
  TABS,
} from '../configuration/constraints.ts';

export const LOCAL_MACHINE_ID = 'local';

export type DashboardTab = (typeof TABS)[number]['id'];
export type ActivityFilter = (typeof ACTIVITY_FILTERS)[number];
export type StatusFilter = (typeof STATUS_FILTERS)[number];
export type KanbanColumnId = (typeof KANBAN_COLUMNS)[number]['id'];
export type HistoryFilter = (typeof HISTORY_FILTERS)[number];
export type StatsRange = (typeof STATS_RANGES)[number]['id'];
export type OrderPriority = (typeof ORDER_PRIORITIES)[number];
export type ModalField = (typeof MODAL_FIELDS)[number];
export type MergeMethod = (typeof MERGE_METHODS)[number];

export type MachineId = string;
export type MachineKind = 'local' | 'vps';

export type ProjectSummary = {
  id: string;
  name: string;
  adapter: string;
  rootPath: string;
  maxCells: number;
  remoteUrl?: string | null;
  configJson?: Record<string, unknown> | null;
};

export type DashboardTarget = {
  machine: string | null;
  cwd: string | null;
};

export type CellSummary = {
  cellId: string;
  state?: string;
};

export type WaitingOnInfo = {
  slug: string;
  status: string;
};

export type OrderStep = {
  stationId?: string;
  status: string;
  attemptsUsed?: number;
  maxAttempts?: number;
};

export type OrderItem = {
  slug: string;
  status: string;
  title?: string;
  line?: string;
  priority?: string;
  issueNumber?: number | null;
  issueUrl?: string | null;
  prNumber?: number | null;
  prUrl?: string | null;
  prOutcome?: string | null;
  waitingOn?: WaitingOnInfo | null;
  planId?: string | null;
  host?: string | null;
  machineId?: MachineId | null;
  machineLabel?: string | null;
  projectId?: string | null;
  projectName?: string | null;
  body?: string;
  isExternalPr?: boolean;
  isForeignIssue?: boolean;
  isDraft?: boolean;
  mergeable?: string | null;
};

export type OrderDetail = {
  steps?: OrderStep[];
  waitingOn?: WaitingOnInfo | null;
};

export type QueueData = {
  desired?: number;
  cells?: CellSummary[];
  orders?: OrderItem[];
};

export type OpenPrItem = {
  number: number;
  url: string | null;
  title: string;
  state: string;
  isDraft: boolean;
  mergeable: string;
  headBranch: string | null;
  baseBranch: string | null;
  updatedAt: string | null;
  orderSlug: string | null;
  orderStatus: string | null;
};

export type InboxIssue = {
  issueNumber: number;
  issueUrl: string | null;
  slug: string;
  state: string;
  title?: string | null;
  line?: string | null;
  priority?: string | null;
  parentSlug?: string | null;
  planId?: string | null;
  host?: string | null;
  status?: string | null;
  error?: string | null;
  body?: string | null;
};

export type InboxData = {
  daemonRunning?: boolean;
  label?: string;
  lines?: string[];
  issues?: InboxIssue[];
};

export type CreatedOrderResult = {
  issueNumber: number | null;
  issueUrl: string | null;
  slug: string;
};

export type IncidentItem = {
  id: string;
  reason?: string;
  triageOwner?: string;
  issueUrl?: string;
  summary?: string;
};

export type StatsTotals = {
  orders?: number;
  jobs?: number;
  passedJobs?: number;
  failedJobs?: number;
  retries?: number;
  envErrorJobs?: number;
  flakyChecks?: number;
  durationMs?: number;
  costUsd?: number;
  ordersByStatus?: Record<string, number>;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
};

export type LineStats = {
  line: string;
  orders?: number;
  jobs?: number;
  passRate?: number | null;
  retries?: number;
  flakyChecks?: number;
  durationMs?: number;
  costUsd?: number;
};

export type RunnerModelStats = {
  runner?: string | null;
  model?: string | null;
  jobs?: number;
  failures?: number;
  envErrorJobs?: number;
  durationMs?: number;
  costUsd?: number;
};

export type TopOrderStats = {
  slug: string;
  line?: string;
  status?: string;
  jobs?: number;
  retries?: number;
  durationMs?: number;
  costUsd?: number;
};

export type StatsData = {
  totals?: StatsTotals;
  byLine?: LineStats[];
  byRunnerModel?: RunnerModelStats[];
  topOrders?: TopOrderStats[];
};

export type CheckRow = {
  slug: string;
  state: string;
};

export type ActivityEvent = {
  timestamp: string;
  kind: string;
  orderSlug?: string;
  cellId: string;
  stationId?: string;
  summary: string;
};

export type SnapshotOptions = {
  sinceSeq?: number | null;
  statsRange: StatsRange;
  activityLimit?: number;
  machineId?: MachineId;
};

export type SnapshotData = {
  version?: string | null;
  host?: string | null;
  projects?: ProjectSummary[];
  seq: number;
  queue: QueueData;
  inbox?: InboxData | null;
  incidents?: IncidentItem[];
  stats?: StatsData | null;
  activity?: ActivityEvent[];
};

export type SnapshotResult =
  { unchanged: true; seq: number } | ({ unchanged: false } & SnapshotData);

export type PrChangedFile = {
  path: string;
  additions?: number;
  deletions?: number;
};

export type PrDetails = {
  number: number;
  title: string;
  state: string;
  isDraft?: boolean;
  mergeable?: string;
  url?: string;
  headBranch?: string;
  baseBranch?: string;
  additions?: number;
  deletions?: number;
  files?: PrChangedFile[];
  diff?: string;
  diffTruncated?: boolean;
};

export type PrChecks = {
  state?: string;
  failed?: string[];
  error?: string;
};

export type PrViewData = {
  pr: PrDetails;
  checks?: PrChecks;
  evidenceFiles?: string[];
};

export type PrPreviewState = {
  slug: string;
  status: string;
  prUrl: string | null;
  prNumber?: number | null;
  isExternalPr?: boolean;
  loading: boolean;
  error: string | null;
  notice: string | null;
  data: PrViewData | null;
  mergeMethod: MergeMethod;
  confirmingMerge: boolean;
};

export type OrderDraft = {
  title: string;
  slug: string;
  line: string;
  priority: OrderPriority;
  parent: string;
  body: string;
};

export type KeyInput = {
  key: string;
  key_char?: string;
  modifiers?: {
    shift?: boolean;
    control?: boolean;
    alt?: boolean;
    platform?: boolean;
  };
};

export type LiveActivity = 'streaming' | 'sending' | 'paused';

export type ConnectionState =
  | { state: 'disconnected' }
  | { state: 'checking_machine' }
  | { state: 'machine_offline'; reason: string }
  | { state: 'needs_login'; command: string }
  | { state: 'discovering' }
  | { state: 'no_daemon' }
  | { state: 'tunneling' }
  | { state: 'live'; seq: number; activity: LiveActivity }
  | { state: 'reconnecting'; attempt: number; reason: string }
  | { state: 'error'; message: string };

export type MachineSession = {
  id: MachineId;
  kind: MachineKind;
  name: string | null;
  label: string;
  target: DashboardTarget;
  connection: ConnectionState;
  url: string | null;
  version: string | null;
  host: string | null;
  projects: ProjectSummary[];
  orders: OrderItem[];
  incidents: IncidentItem[];
  cells: CellSummary[];
  desiredCells: number;
  stats: StatsData | null;
  activity: ActivityEvent[];
  lastEventSeq: number | null;
  error: string | null;
  paused: boolean;
  generation: number;
};

export type MachinePickerRequest =
  | { kind: 'issue'; issue: InboxIssue }
  | { kind: 'plan'; planId: string; issues: readonly InboxIssue[] };

export type MachinePickerState = {
  request: MachinePickerRequest;
  localRemoteUrl: string | null;
  localRepoAvailable: boolean;
  loading: boolean;
};

export type PromotionErrorState = {
  message: string;
  machineId: MachineId;
  host: string;
  lockRefs: string[];
  request: MachinePickerRequest;
  remoteUrl?: string | null;
};

export type DashboardState = {
  machines: Record<MachineId, MachineSession>;
  selectedTarget: DashboardTarget | null;
  targetPickerOpen: boolean;
  selectedMachineFilter: MachineId | 'all';
  selectedRepoFilter: string | 'all';
  machinePicker: MachinePickerState | null;
  promotionError: PromotionErrorState | null;
  tab: DashboardTab;
  filter: StatusFilter;
  historyFilter: HistoryFilter;
  historyPage: number;
  statsRange: StatsRange;
  page: number;
  selectedSlug: string | null;
  selectedInboxIssue: number | null;
  confirmKey: string | null;
  connection: ConnectionState;
  busy: string | null;
  error: string | null;
  notice: string | null;
  noticeUrl: string | null;
  queue: QueueData | null;
  checksBySlug: Record<string, CheckRow>;
  orderDetails: Record<string, OrderDetail>;
  loadingDetailSlug: string | null;
  inbox: InboxData | null;
  openPrs: OpenPrItem[];
  incidents: IncidentItem[];
  stats: StatsData | null;
  activity: ActivityEvent[];
  activityFilter: ActivityFilter;
  version: string | null;
  currentHost: string | null;
  collapsedPlans: Record<string, boolean>;
  lastEventSeq: number | null;
  targetGeneration: number;
  lastChecksAt: number | null;
  lastInboxAt: number | null;
  lastOpenPrsAt: number | null;
  lastSyncAt: number | null;
  prPreview: PrPreviewState | null;
};

export const machineIdOf = (machine: string | null | undefined): MachineId => {
  if (typeof machine !== 'string') return LOCAL_MACHINE_ID;
  const normalized = machine.trim().toLowerCase();
  return normalized.length > 0 ? normalized : LOCAL_MACHINE_ID;
};

export const machineKindOf = (id: MachineId): MachineKind =>
  id === LOCAL_MACHINE_ID ? 'local' : 'vps';

export const compareMachineSessions = (
  a: Pick<MachineSession, 'id' | 'kind' | 'name'>,
  b: Pick<MachineSession, 'id' | 'kind' | 'name'>,
): number => {
  if (a.kind !== b.kind) return a.kind === 'local' ? -1 : 1;
  return (a.name ?? a.id).localeCompare(b.name ?? b.id);
};

export const sortMachineSessions = (
  sessions: readonly MachineSession[],
): MachineSession[] => [...sessions].sort(compareMachineSessions);

export const createEmptyMachineSession = (
  target: DashboardTarget,
): MachineSession => {
  const name =
    typeof target.machine === 'string' && target.machine.trim().length > 0
      ? target.machine.trim()
      : null;
  const id = machineIdOf(name);
  const kind = machineKindOf(id);
  return {
    id,
    kind,
    name,
    label: name ?? 'This computer',
    target: { machine: name, cwd: target.cwd ?? null },
    connection: { state: 'disconnected' },
    url: null,
    version: null,
    host: null,
    projects: [],
    orders: [],
    incidents: [],
    cells: [],
    desiredCells: 0,
    stats: null,
    activity: [],
    lastEventSeq: null,
    error: null,
    paused: false,
    generation: 0,
  };
};
