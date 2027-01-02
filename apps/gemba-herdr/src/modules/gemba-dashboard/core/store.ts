import { INITIAL_CONNECTION } from '../domain/connection-fsm.ts';
import {
  createEmptyMachineSession,
  LOCAL_MACHINE_ID,
  machineIdOf,
  sortMachineSessions,
  type DashboardState,
  type DashboardTarget,
  type IncidentItem,
  type MachineId,
  type MachineSession,
  type OrderItem,
} from '../domain/models.ts';

export type DashboardStore = {
  state: DashboardState;
};

export const createDashboardStore = (): DashboardStore => ({
  state: {
    machines: {},
    selectedTarget: null,
    targetPickerOpen: false,
    selectedMachineFilter: 'all',
    selectedRepoFilter: 'all',
    machinePicker: null,
    promotionError: null,
    tab: 'overall',
    filter: 'all',
    historyFilter: 'all',
    historyPage: 0,
    statsRange: 'all',
    page: 0,
    selectedSlug: null,
    selectedInboxIssue: null,
    confirmKey: null,
    connection: INITIAL_CONNECTION,
    busy: null,
    error: null,
    notice: null,
    noticeUrl: null,
    queue: null,
    checksBySlug: {},
    orderDetails: {},
    loadingDetailSlug: null,
    inbox: null,
    openPrs: [],
    incidents: [],
    stats: null,
    activity: [],
    activityFilter: 'all',
    version: null,
    currentHost: null,
    collapsedPlans: {},
    lastEventSeq: null,
    targetGeneration: 0,
    lastChecksAt: null,
    lastInboxAt: null,
    lastOpenPrsAt: null,
    lastSyncAt: null,
    prPreview: null,
  },
});

export const ensureMachineSession = (
  store: DashboardStore,
  target: DashboardTarget,
): MachineSession => {
  const id = machineIdOf(target.machine);
  const existing = store.state.machines[id];
  if (existing) {
    if (target.cwd && existing.target.cwd !== target.cwd) {
      existing.target = { ...existing.target, cwd: target.cwd };
    }
    return existing;
  }
  const created = createEmptyMachineSession(target);
  store.state.machines[id] = created;
  return created;
};

export const projectMachineToState = (
  store: DashboardStore,
  machineId: MachineId,
): void => {
  const session = store.state.machines[machineId];
  if (!session) return;
  store.state.connection = session.connection;
  store.state.error = session.error;
  store.state.version = session.version;
  store.state.currentHost = session.host;
  store.state.lastEventSeq = session.lastEventSeq;
  store.state.queue =
    session.orders.length > 0 ||
    session.cells.length > 0 ||
    session.desiredCells > 0 ||
    session.connection.state === 'live'
      ? {
          desired: session.desiredCells,
          cells: session.cells,
          orders: session.orders,
        }
      : null;
  store.state.incidents = session.incidents;
  store.state.stats = session.stats;
  store.state.activity = session.activity;
};

export const localMachine = (state: DashboardState): MachineSession | null =>
  state.machines[LOCAL_MACHINE_ID] ?? null;

export const vpsMachines = (state: DashboardState): MachineSession[] =>
  sortMachineSessions(
    Object.values(state.machines).filter((session) => session.kind === 'vps'),
  );

export const orderedMachines = (state: DashboardState): MachineSession[] =>
  sortMachineSessions(Object.values(state.machines));

export const allOrders = (state: DashboardState): OrderItem[] => {
  const orders: OrderItem[] = [];
  for (const session of orderedMachines(state)) {
    const projectById = new Map(
      session.projects.map((project) => [project.id, project]),
    );
    for (const order of session.orders) {
      const matchedProject = order.projectId
        ? projectById.get(order.projectId)
        : undefined;
      orders.push({
        ...order,
        host: order.host ?? session.host ?? session.id,
        machineId: order.machineId ?? session.id,
        machineLabel: order.machineLabel ?? session.label,
        projectName:
          order.projectName ?? matchedProject?.name ?? order.projectId ?? null,
      });
    }
  }
  return orders;
};

export const allIncidents = (state: DashboardState): IncidentItem[] => {
  const incidents: IncidentItem[] = [];
  for (const session of orderedMachines(state)) {
    for (const incident of session.incidents) {
      incidents.push(incident);
    }
  }
  return incidents;
};

export const onlineCount = (state: DashboardState): number =>
  Object.values(state.machines).filter(
    (session) => session.connection.state === 'live',
  ).length;
