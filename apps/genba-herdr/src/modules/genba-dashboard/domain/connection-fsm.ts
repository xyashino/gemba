import type { SharedMachineEntry } from '../../../shared/domain/genba-machine.ts';
import type { ConnectionState, LiveActivity } from './models.ts';

export const INITIAL_CONNECTION: ConnectionState = { state: 'disconnected' };

export type ConnectionEvent =
  | { type: 'check_machine' }
  | { type: 'machine_offline'; reason: string }
  | { type: 'needs_login'; command: string }
  | { type: 'machine_ready' }
  | { type: 'no_daemon' }
  | { type: 'tunnel_started' }
  | { type: 'connected'; seq: number; activity?: LiveActivity }
  | { type: 'set_activity'; activity: LiveActivity }
  | { type: 'update_seq'; seq: number }
  | { type: 'recoverable_error'; reason: string }
  | { type: 'fail'; message: string }
  | { type: 'disconnect' };

const nextAttemptOf = (current: ConnectionState): number =>
  current.state === 'reconnecting' ? current.attempt + 1 : 1;

export const transitionConnection = (
  current: ConnectionState,
  event: ConnectionEvent,
): ConnectionState => {
  switch (event.type) {
    case 'check_machine':
      return { state: 'checking_machine' };
    case 'machine_offline':
      return { state: 'machine_offline', reason: event.reason };
    case 'needs_login':
      return { state: 'needs_login', command: event.command };
    case 'machine_ready':
      return { state: 'discovering' };
    case 'no_daemon':
      return { state: 'no_daemon' };
    case 'tunnel_started':
      return { state: 'tunneling' };
    case 'connected':
      return {
        state: 'live',
        seq: event.seq,
        activity: event.activity ?? 'streaming',
      };
    case 'set_activity':
      if (current.state !== 'live') return current;
      return { ...current, activity: event.activity };
    case 'update_seq':
      if (current.state !== 'live') return current;
      return { ...current, seq: Math.max(current.seq, event.seq) };
    case 'recoverable_error':
      return {
        state: 'reconnecting',
        attempt: nextAttemptOf(current),
        reason: event.reason,
      };
    case 'fail':
      return { state: 'error', message: event.message };
    case 'disconnect':
      return { state: 'disconnected' };
  }
};

export const isConnectionLoading = (conn: ConnectionState): boolean => {
  switch (conn.state) {
    case 'checking_machine':
    case 'discovering':
    case 'tunneling':
    case 'reconnecting':
      return true;
    case 'disconnected':
    case 'machine_offline':
    case 'needs_login':
    case 'no_daemon':
    case 'live':
    case 'error':
      return false;
  }
};

export const isConnectionLive = (conn: ConnectionState): boolean =>
  conn.state === 'live';

export const isConnectionBusySending = (conn: ConnectionState): boolean =>
  conn.state === 'live' && conn.activity === 'sending';

export const isMachineGated = (conn: ConnectionState): boolean =>
  conn.state === 'machine_offline' || conn.state === 'needs_login';

export const canStartFactory = (conn: ConnectionState): boolean =>
  conn.state === 'no_daemon' || conn.state === 'error';

export const evaluateMachineGate = (
  machineName: string | null | undefined,
  machines: readonly SharedMachineEntry[],
): ConnectionState | null => {
  if (!machineName) return null;
  const entry = machines.find((m) => m.name === machineName);
  if (!entry) return null;
  switch (entry.state) {
    case 'connected':
      return null;
    case 'needs_login':
      return {
        state: 'needs_login',
        command: `hc machine login ${machineName}`,
      };
    case 'unreachable':
    case 'asleep':
      return {
        state: 'machine_offline',
        reason: entry.why || `${machineName} is ${entry.state}`,
      };
    case 'reconnecting':
      return {
        state: 'reconnecting',
        attempt: 1,
        reason: entry.why || `Reconnecting to ${machineName}`,
      };
  }
};

export const connectionStatusLabel = (conn: ConnectionState): string => {
  switch (conn.state) {
    case 'disconnected':
      return 'Disconnected';
    case 'checking_machine':
      return 'Checking machine...';
    case 'machine_offline':
      return 'Machine offline';
    case 'needs_login':
      return 'Login required';
    case 'discovering':
      return 'Discovering...';
    case 'no_daemon':
      return 'Factory stopped';
    case 'tunneling':
      return 'Connecting tunnel...';
    case 'live':
      return conn.activity === 'paused'
        ? `Paused · #${conn.seq}`
        : conn.activity === 'sending'
          ? `Syncing · #${conn.seq}`
          : `Live · #${conn.seq}`;
    case 'reconnecting':
      return `Reconnecting (${conn.attempt})...`;
    case 'error':
      return 'Connection error';
  }
};
