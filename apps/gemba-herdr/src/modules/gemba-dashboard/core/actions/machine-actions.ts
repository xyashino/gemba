import type { ExecResult } from 'herdr';
import { transitionConnection } from '../../domain/connection-fsm.ts';
import {
  machineIdOf,
  type DashboardTarget,
  type MachineId,
} from '../../domain/models.ts';
import type { GembaClient } from '../../integration/gemba-client.ts';
import {
  errorOutputOf,
  parseUpdateOutcome,
} from '../../integration/mappers.ts';
import { projectMachineToState, type DashboardStore } from '../store.ts';

export type StartServerFn = (target: DashboardTarget) => Promise<ExecResult>;
export type UpdateServerFn = (target: DashboardTarget) => Promise<ExecResult>;

export const scaleMachineCells = async (
  store: DashboardStore,
  client: GembaClient | undefined,
  activeTarget: () => DashboardTarget,
  machineId: MachineId,
  count: number,
  refresh: (
    notify: () => void,
    opts?: { forceSnapshot?: boolean },
  ) => Promise<void>,
  notify: () => void,
): Promise<void> => {
  if (store.state.busy) return;
  const session = store.state.machines[machineId];
  if (!session) return;
  if (!client) {
    store.state.error = 'Factory client unavailable';
    notify();
    return;
  }
  const nextCount = Math.max(0, Math.floor(count));
  store.state.confirmKey = null;
  store.state.busy = 'Scale';
  store.state.error = null;
  store.state.notice = null;
  store.state.noticeUrl = null;
  notify();
  try {
    const outcome = await client.send(
      '/api/v1/cells/scale',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ count: nextCount }),
      },
      machineId,
    );
    if (!outcome.ok) {
      throw new Error(outcome.reason);
    }
    session.desiredCells = nextCount;
    if (machineIdOf(activeTarget().machine) === machineId) {
      projectMachineToState(store, machineId);
    }
    store.state.notice = `${session.label}: scaled to ${nextCount}`;
    store.state.busy = null;
    await refresh(notify, { forceSnapshot: true });
  } catch (err) {
    store.state.error = err instanceof Error ? err.message : String(err);
    store.state.busy = null;
    notify();
  }
};

export const stopMachine = async (
  store: DashboardStore,
  client: GembaClient | undefined,
  activeTarget: () => DashboardTarget,
  disconnectMachine: (
    machineId: MachineId,
    notify?: () => void,
  ) => Promise<void>,
  machineId: MachineId,
  notify: () => void,
): Promise<void> => {
  if (store.state.busy) return;
  const session = store.state.machines[machineId];
  if (!session) return;
  if (!client) {
    store.state.error = 'Factory client unavailable';
    notify();
    return;
  }
  store.state.confirmKey = null;
  store.state.busy = 'Stop';
  store.state.error = null;
  store.state.notice = null;
  store.state.noticeUrl = null;
  notify();
  try {
    const outcome = await client.send(
      '/api/v1/shutdown',
      { method: 'POST' },
      machineId,
    );
    if (!outcome.ok) {
      throw new Error(outcome.reason);
    }
    await disconnectMachine(machineId);
    session.connection = transitionConnection(session.connection, {
      type: 'no_daemon',
    });
    session.cells = [];
    session.desiredCells = 0;
    session.version = null;
    session.error = null;
    if (machineIdOf(activeTarget().machine) === machineId) {
      projectMachineToState(store, machineId);
    }
    store.state.notice = `Stopped ${session.label}`;
    store.state.busy = null;
    notify();
  } catch (err) {
    store.state.error = err instanceof Error ? err.message : String(err);
    store.state.busy = null;
    notify();
  }
};

export const startMachine = async (
  store: DashboardStore,
  startServer: StartServerFn,
  connectMachine: (
    target: DashboardTarget,
    notify: () => void,
  ) => Promise<void>,
  machineId: MachineId,
  notify: () => void,
): Promise<void> => {
  if (store.state.busy) return;
  const session = store.state.machines[machineId];
  if (!session) return;
  store.state.confirmKey = null;
  store.state.busy = 'Start';
  store.state.error = null;
  store.state.notice = null;
  store.state.noticeUrl = null;
  notify();
  try {
    const res = await startServer(session.target);
    if (res.code !== 0) {
      throw new Error(
        errorOutputOf(
          res.stdout,
          res.stderr,
          `Start failed (exit ${res.code})`,
        ),
      );
    }
    store.state.notice = `Started ${session.label}`;
    store.state.busy = null;
    await connectMachine(session.target, notify);
  } catch (err) {
    store.state.error = err instanceof Error ? err.message : String(err);
    store.state.busy = null;
    notify();
  }
};

export const updateMachine = async (
  store: DashboardStore,
  updateServer: UpdateServerFn,
  activeTarget: () => DashboardTarget,
  connectMachine: (
    target: DashboardTarget,
    notify: () => void,
  ) => Promise<void>,
  refreshMachine: (
    machineId: MachineId,
    notify: () => void,
    opts?: { forceSnapshot?: boolean },
  ) => Promise<void>,
  machineId: MachineId,
  notify: () => void,
): Promise<void> => {
  if (store.state.busy) return;
  const session = store.state.machines[machineId];
  if (!session) return;
  if (
    session.connection.state === 'machine_offline' ||
    session.connection.state === 'needs_login'
  ) {
    return;
  }
  store.state.confirmKey = null;
  store.state.busy = 'Update';
  store.state.error = null;
  store.state.notice = null;
  store.state.noticeUrl = null;
  notify();
  try {
    const res = await updateServer(session.target);
    const outcome = parseUpdateOutcome(
      session.label,
      res.code,
      res.stdout,
      res.stderr,
    );
    store.state.busy = null;
    if (outcome.error) {
      if (outcome.shouldRefresh) {
        await connectMachine(session.target, notify);
      }
      session.error = outcome.notice;
      if (machineIdOf(activeTarget().machine) === machineId) {
        projectMachineToState(store, machineId);
      }
      store.state.error = outcome.notice;
      notify();
      return;
    }
    session.error = null;
    store.state.notice = outcome.notice;
    if (outcome.upToDate) {
      await refreshMachine(machineId, notify, { forceSnapshot: true });
    } else {
      await connectMachine(session.target, notify);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    session.error = message;
    if (machineIdOf(activeTarget().machine) === machineId) {
      projectMachineToState(store, machineId);
    }
    store.state.error = message;
    store.state.busy = null;
    notify();
  }
};
