import { describe, expect, it } from 'vitest';
import {
  INITIAL_CONNECTION,
  canStartFactory,
  connectionStatusLabel,
  evaluateMachineGate,
  isConnectionBusySending,
  isConnectionLive,
  isConnectionLoading,
  isMachineGated,
  transitionConnection,
} from '../domain/connection-fsm.ts';

describe('connection FSM', () => {
  it('transitions through check, discover, tunnel, live, pause, reconnect, and disconnect', () => {
    let conn = INITIAL_CONNECTION;
    expect(conn).toEqual({ state: 'disconnected' });
    expect(isConnectionLoading(conn)).toBe(false);
    expect(canStartFactory(conn)).toBe(false);

    conn = transitionConnection(conn, { type: 'check_machine' });
    expect(conn).toEqual({ state: 'checking_machine' });
    expect(isConnectionLoading(conn)).toBe(true);

    conn = transitionConnection(conn, { type: 'machine_ready' });
    expect(conn).toEqual({ state: 'discovering' });
    expect(isConnectionLoading(conn)).toBe(true);

    conn = transitionConnection(conn, { type: 'tunnel_started' });
    expect(conn).toEqual({ state: 'tunneling' });
    expect(isConnectionLoading(conn)).toBe(true);

    conn = transitionConnection(conn, {
      type: 'connected',
      seq: 5,
      activity: 'streaming',
    });
    expect(conn).toEqual({ state: 'live', seq: 5, activity: 'streaming' });
    expect(isConnectionLive(conn)).toBe(true);
    expect(isConnectionBusySending(conn)).toBe(false);
    expect(connectionStatusLabel(conn)).toBe('Live · #5');

    conn = transitionConnection(conn, {
      type: 'set_activity',
      activity: 'sending',
    });
    expect(isConnectionBusySending(conn)).toBe(true);
    expect(connectionStatusLabel(conn)).toBe('Syncing · #5');

    conn = transitionConnection(conn, { type: 'update_seq', seq: 9 });
    expect(conn).toEqual({ state: 'live', seq: 9, activity: 'sending' });
    conn = transitionConnection(conn, { type: 'update_seq', seq: 3 });
    expect(conn).toEqual({ state: 'live', seq: 9, activity: 'sending' });

    conn = transitionConnection(conn, {
      type: 'set_activity',
      activity: 'paused',
    });
    expect(connectionStatusLabel(conn)).toBe('Paused · #9');

    conn = transitionConnection(conn, {
      type: 'recoverable_error',
      reason: 'Unauthorized (401)',
    });
    expect(conn).toEqual({
      state: 'reconnecting',
      attempt: 1,
      reason: 'Unauthorized (401)',
    });
    expect(isConnectionLoading(conn)).toBe(true);

    conn = transitionConnection(conn, {
      type: 'recoverable_error',
      reason: 'ECONNREFUSED',
    });
    expect(conn).toEqual({
      state: 'reconnecting',
      attempt: 2,
      reason: 'ECONNREFUSED',
    });

    conn = transitionConnection(conn, { type: 'machine_ready' });
    expect(conn).toEqual({ state: 'discovering' });

    conn = transitionConnection(conn, { type: 'disconnect' });
    expect(conn).toEqual({ state: 'disconnected' });
  });

  it('never allows starting factory when machine is offline or needs login', () => {
    const offline = transitionConnection(INITIAL_CONNECTION, {
      type: 'machine_offline',
      reason: 'host unreachable',
    });
    expect(isMachineGated(offline)).toBe(true);
    expect(canStartFactory(offline)).toBe(false);

    const needsLogin = transitionConnection(INITIAL_CONNECTION, {
      type: 'needs_login',
      command: 'hc machine login vps-1',
    });
    expect(isMachineGated(needsLogin)).toBe(true);
    expect(canStartFactory(needsLogin)).toBe(false);

    const noDaemon = transitionConnection(INITIAL_CONNECTION, {
      type: 'no_daemon',
    });
    expect(isMachineGated(noDaemon)).toBe(false);
    expect(canStartFactory(noDaemon)).toBe(true);

    const error = transitionConnection(INITIAL_CONNECTION, {
      type: 'fail',
      message: 'boom',
    });
    expect(canStartFactory(error)).toBe(true);
  });

  it('gates remote targets based on shared machine health and allows local or unknown machines', () => {
    const machines = [
      {
        name: 'vps-off',
        target: 'vps-off',
        state: 'unreachable' as const,
        why: 'ssh timeout',
        hasGenba: true,
      },
      {
        name: 'vps-sleep',
        target: 'vps-sleep',
        state: 'asleep' as const,
        hasGenba: true,
      },
      {
        name: 'vps-auth',
        target: 'vps-auth',
        state: 'needs_login' as const,
        hasGenba: false,
      },
      {
        name: 'vps-rec',
        target: 'vps-rec',
        state: 'reconnecting' as const,
        hasGenba: true,
      },
      {
        name: 'vps-ok',
        target: 'vps-ok',
        state: 'connected' as const,
        hasGenba: true,
      },
    ];

    expect(evaluateMachineGate(null, machines)).toBeNull();
    expect(evaluateMachineGate('vps-unknown', machines)).toBeNull();
    expect(evaluateMachineGate('vps-ok', machines)).toBeNull();
    expect(evaluateMachineGate('vps-off', machines)).toEqual({
      state: 'machine_offline',
      reason: 'ssh timeout',
    });
    expect(evaluateMachineGate('vps-sleep', machines)).toEqual({
      state: 'machine_offline',
      reason: 'vps-sleep is asleep',
    });
    expect(evaluateMachineGate('vps-auth', machines)).toEqual({
      state: 'needs_login',
      command: 'hc machine login vps-auth',
    });
    expect(evaluateMachineGate('vps-rec', machines)).toEqual({
      state: 'reconnecting',
      attempt: 1,
      reason: 'Reconnecting to vps-rec',
    });
  });

  it('ignores live-only activity and seq events outside live state', () => {
    const offline = { state: 'machine_offline' as const, reason: 'down' };
    expect(
      transitionConnection(offline, {
        type: 'set_activity',
        activity: 'paused',
      }),
    ).toBe(offline);
    expect(transitionConnection(offline, { type: 'update_seq', seq: 10 })).toBe(
      offline,
    );
  });
});
