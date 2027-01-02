import { createCliFactoryClient } from '@repo/factory-client/cli-client';
import { ApiError, ApiUnreachableError } from '@repo/factory-client/errors';
import type { ExecOptions, ExecResult } from 'herdr';
import type { SharedMachineEntry } from '../../../shared/domain/gemba-machine.ts';
import {
  TUNNEL_POLL_MS,
  TUNNEL_TIMEOUT_MS,
} from '../configuration/constraints.ts';
import {
  LOCAL_MACHINE_ID,
  machineIdOf,
  type DashboardTarget,
  type MachineId,
} from '../domain/models.ts';
import { parseJson } from './mappers.ts';

const RECOVERABLE_ERROR_RE = /401|unauthori|econnrefused|connection refused/i;
const UNKNOWN_CMD_RE =
  /unknown command|unrecognized command|no such command|usage:\s*(gemba|gc)/i;

export type LocalExecFn = (
  cmd: string,
  args: readonly string[],
  opts?: ExecOptions,
) => Promise<ExecResult>;

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export type TunnelConnectOutcome =
  | { status: 'connected'; url: string; eventSeq: number }
  | { status: 'no_daemon' }
  | { status: 'unsupported' }
  | { status: 'error'; message: string };

export type SendOutcome =
  | { ok: true; status: number; body: string }
  | { ok: false; recoverable: boolean; reason: string };

export type EventStreamHandlers = {
  onEvent: (seq: number | null, event: unknown) => void;
  onRecoverableError: (reason: string) => void;
  onSnapshot?: (body: string) => void;
};

export type GembaClient = {
  readonly connected: boolean;
  readonly url: string | null;
  connectedFor?: (machineId: MachineId) => boolean;
  urlFor?: (machineId: MachineId) => string | null;
  connect: (target: DashboardTarget) => Promise<TunnelConnectOutcome>;
  disconnect: (target?: DashboardTarget | null) => Promise<void>;
  send: (
    path: string,
    init?: RequestInit,
    machineId?: MachineId,
  ) => Promise<SendOutcome>;
  subscribeEvents: (
    sinceSeq: number,
    handlers: EventStreamHandlers,
    signal: AbortSignal,
    machineId?: MachineId,
  ) => Promise<void>;
};

export type GembaClientDeps = {
  execLocal: LocalExecFn;
  fetchFn?: FetchLike | null;
  pollMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  getMachines?: () => readonly SharedMachineEntry[];
};

type RawTunnelResponse = {
  state?: unknown;
  url?: unknown;
  token?: unknown;
  eventSeq?: unknown;
};

type MachineEndpointState = {
  url: string;
  token: string;
  target: DashboardTarget;
  streamController: AbortController | null;
};

const defaultFetch = (): FetchLike | null => {
  const candidate = (globalThis as { fetch?: unknown }).fetch;
  return typeof candidate === 'function' ? (candidate as FetchLike) : null;
};

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });

const resolveSshTarget = (
  machine: string,
  getMachines?: () => readonly SharedMachineEntry[],
): string => {
  const entry = getMachines?.().find((item) => item.name === machine);
  return entry?.target && entry.target.length > 0 ? entry.target : machine;
};

const buildTunnelArgs = (
  subcommand: 'connect' | 'disconnect',
  target: DashboardTarget,
  getMachines?: () => readonly SharedMachineEntry[],
): string[] => {
  const args = ['tunnel', subcommand];
  if (target.machine) {
    args.push('--ssh', resolveSshTarget(target.machine, getMachines));
  }
  args.push('--json');
  return args;
};

const isRecoverableMessage = (msg: string): boolean =>
  RECOVERABLE_ERROR_RE.test(msg);

const isUnsupportedCommand = (
  code: number,
  stdout: string,
  stderr: string,
): boolean => {
  if (code === 0) return false;
  if (UNKNOWN_CMD_RE.test(`${stderr}${stdout}`)) return true;
  return code === 2;
};

const authHeadersFor = (
  token: string,
  extra?: HeadersInit,
): Record<string, string> => {
  const headers: Record<string, string> = {};
  if (extra && typeof extra === 'object' && !Array.isArray(extra)) {
    Object.assign(headers, extra as Record<string, string>);
  }
  headers.Authorization = `Bearer ${token}`;
  return headers;
};

export const createGembaClient = (deps: GembaClientDeps): GembaClient => {
  const timeoutMs = deps.timeoutMs ?? TUNNEL_TIMEOUT_MS;
  const pollMs = deps.pollMs ?? TUNNEL_POLL_MS;
  const sleep = deps.sleep ?? defaultSleep;
  const fetchFn = deps.fetchFn === undefined ? defaultFetch() : deps.fetchFn;

  const sessions = new Map<MachineId, MachineEndpointState>();
  let defaultMachineId: MachineId | null = null;
  let tunnelSupported: boolean | null = null;

  const resolveEndpoint = (
    machineId?: MachineId,
  ): { id: MachineId; entry: MachineEndpointState } | null => {
    if (machineId !== undefined) {
      const entry = sessions.get(machineId);
      return entry ? { id: machineId, entry } : null;
    }
    if (defaultMachineId !== null) {
      const entry = sessions.get(defaultMachineId);
      if (entry) return { id: defaultMachineId, entry };
    }
    const local = sessions.get(LOCAL_MACHINE_ID);
    if (local) return { id: LOCAL_MACHINE_ID, entry: local };
    const first = sessions.entries().next();
    if (!first.done) {
      return { id: first.value[0], entry: first.value[1] };
    }
    return null;
  };

  const abortSessionStream = (entry: MachineEndpointState): void => {
    if (entry.streamController) {
      entry.streamController.abort();
      entry.streamController = null;
    }
  };

  const clearSession = (machineId: MachineId): MachineEndpointState | null => {
    const existing = sessions.get(machineId);
    if (!existing) return null;
    abortSessionStream(existing);
    sessions.delete(machineId);
    if (defaultMachineId === machineId) {
      const next = sessions.keys().next();
      defaultMachineId = next.done ? null : next.value;
    }
    return existing;
  };

  const disconnectTarget = async (target: DashboardTarget): Promise<void> => {
    const machineId = machineIdOf(target.machine);
    const shouldCloseTunnel =
      tunnelSupported === true && sessions.has(machineId);
    const removed = clearSession(machineId);
    if (!shouldCloseTunnel) return;
    const closeTarget = removed?.target ?? target;
    try {
      await deps.execLocal(
        'gc',
        buildTunnelArgs('disconnect', closeTarget, deps.getMachines),
        { timeout: timeoutMs },
      );
    } catch {
      return;
    }
  };

  const connect = async (
    target: DashboardTarget,
  ): Promise<TunnelConnectOutcome> => {
    if (tunnelSupported === false) {
      return { status: 'unsupported' };
    }
    const machineId = machineIdOf(target.machine);
    try {
      const res = await deps.execLocal(
        'gc',
        buildTunnelArgs('connect', target, deps.getMachines),
        { timeout: timeoutMs },
      );
      if (res.code !== 0) {
        if (isUnsupportedCommand(res.code, res.stdout, res.stderr)) {
          tunnelSupported = false;
          return { status: 'unsupported' };
        }
        const message =
          `${res.stderr}${res.stdout}`.trim() ||
          `gc tunnel connect exited ${res.code}`;
        return { status: 'error', message };
      }
      const parsed = parseJson<RawTunnelResponse>(res.stdout);
      if (!parsed || typeof parsed !== 'object') {
        return {
          status: 'error',
          message: 'Failed to parse gc tunnel connect --json output',
        };
      }
      if (parsed.state === 'no_daemon') {
        tunnelSupported = true;
        clearSession(machineId);
        return { status: 'no_daemon' };
      }
      if (
        parsed.state === 'connected' &&
        typeof parsed.url === 'string' &&
        parsed.url.length > 0 &&
        typeof parsed.token === 'string'
      ) {
        tunnelSupported = true;
        const previous = sessions.get(machineId);
        if (previous) {
          abortSessionStream(previous);
        }
        const url = parsed.url.replace(/\/+$/, '');
        sessions.set(machineId, {
          url,
          token: parsed.token,
          target: {
            machine: target.machine ?? null,
            cwd: target.cwd ?? null,
          },
          streamController: null,
        });
        defaultMachineId = machineId;
        const eventSeq =
          typeof parsed.eventSeq === 'number' &&
          Number.isFinite(parsed.eventSeq)
            ? parsed.eventSeq
            : 0;
        return { status: 'connected', url, eventSeq };
      }
      return {
        status: 'error',
        message: 'Unexpected gc tunnel connect response',
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { status: 'error', message };
    }
  };

  const disconnect = async (target?: DashboardTarget | null): Promise<void> => {
    if (target) {
      await disconnectTarget(target);
      return;
    }
    const targets = [...sessions.values()].map((entry) => entry.target);
    await Promise.allSettled(targets.map((entry) => disconnectTarget(entry)));
  };

  const send = async (
    path: string,
    init: RequestInit = {},
    machineId?: MachineId,
  ): Promise<SendOutcome> => {
    const resolved = resolveEndpoint(machineId);
    if (!resolved || !fetchFn) {
      return {
        ok: false,
        recoverable: true,
        reason: 'Tunnel not connected',
      };
    }
    try {
      const response = await fetchFn(`${resolved.entry.url}${path}`, {
        ...init,
        headers: authHeadersFor(resolved.entry.token, init.headers),
      });
      const body = await response.text();
      if (response.status === 401) {
        return {
          ok: false,
          recoverable: true,
          reason: 'Unauthorized (401)',
        };
      }
      if (!response.ok) {
        return {
          ok: false,
          recoverable: false,
          reason: body.trim() || `HTTP ${response.status}`,
        };
      }
      return { ok: true, status: response.status, body };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        recoverable: isRecoverableMessage(reason),
        reason,
      };
    }
  };

  const pollSnapshot = async (
    machineId: MachineId,
    initialSeq: number,
    handlers: EventStreamHandlers,
    signal: AbortSignal,
  ): Promise<void> => {
    let cursorSeq = initialSeq;
    while (!signal.aborted && sessions.has(machineId)) {
      const snap = await send(
        `/api/v1/snapshot?sinceSeq=${encodeURIComponent(String(cursorSeq))}`,
        {},
        machineId,
      );
      if (signal.aborted) return;
      if (!snap.ok) {
        if (snap.recoverable) {
          handlers.onRecoverableError(snap.reason);
          return;
        }
      } else {
        handlers.onSnapshot?.(snap.body);
        const parsed = parseJson<{ seq?: unknown }>(snap.body);
        if (
          parsed &&
          typeof parsed.seq === 'number' &&
          Number.isFinite(parsed.seq)
        ) {
          cursorSeq = Math.max(cursorSeq, parsed.seq);
        }
      }
      await sleep(pollMs, signal);
    }
  };

  const subscribeEvents = async (
    sinceSeq: number,
    handlers: EventStreamHandlers,
    signal: AbortSignal,
    machineId?: MachineId,
  ): Promise<void> => {
    const resolved = resolveEndpoint(machineId);
    if (!resolved || !fetchFn) return;
    const { id, entry } = resolved;
    abortSessionStream(entry);
    const localAbort = new AbortController();
    entry.streamController = localAbort;
    const onParentAbort = () => localAbort.abort();
    signal.addEventListener('abort', onParentAbort, { once: true });

    let cursorSeq = sinceSeq;
    let bodyMissing = false;
    let lastFetchReason: string | null = null;
    const api = createCliFactoryClient({
      url: entry.url,
      token: entry.token,
      fetch: async (input, init) => {
        try {
          const response = await fetchFn(input, init);
          if (response.ok && response.body === null) {
            bodyMissing = true;
          }
          return response;
        } catch (err) {
          lastFetchReason = err instanceof Error ? err.message : String(err);
          throw err;
        }
      },
    });

    try {
      let receivedStream = false;
      for await (const frame of api.events.stream(localAbort.signal, {
        since: cursorSeq,
      })) {
        receivedStream = true;
        if (localAbort.signal.aborted) break;
        const seq = frame.seq ?? null;
        if (seq !== null) cursorSeq = Math.max(cursorSeq, seq);
        handlers.onEvent(seq, frame.data);
      }
      if (localAbort.signal.aborted) return;
      if (!receivedStream && bodyMissing) {
        await pollSnapshot(id, cursorSeq, handlers, localAbort.signal);
      }
    } catch (err) {
      if (localAbort.signal.aborted) return;
      if (err instanceof ApiError && err.status === 401) {
        handlers.onRecoverableError('Unauthorized (401)');
        return;
      }
      if (err instanceof ApiUnreachableError) {
        handlers.onRecoverableError(lastFetchReason ?? err.message);
        return;
      }
      const reason = err instanceof Error ? err.message : String(err);
      handlers.onRecoverableError(reason);
    } finally {
      signal.removeEventListener('abort', onParentAbort);
      if (entry.streamController === localAbort) {
        entry.streamController = null;
      }
    }
  };

  return {
    get connected() {
      return resolveEndpoint() !== null;
    },
    get url() {
      return resolveEndpoint()?.entry.url ?? null;
    },
    connectedFor: (machineId) => sessions.has(machineId),
    urlFor: (machineId) => sessions.get(machineId)?.url ?? null,
    connect,
    disconnect,
    send,
    subscribeEvents,
  };
};
