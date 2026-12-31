import { createCliFactoryClient } from '@repo/factory-client/cli-client';
import { ApiError, ApiUnreachableError } from '@repo/factory-client/errors';
import type { ExecOptions, ExecResult } from 'herdr';
import type { SharedMachineEntry } from '../../../shared/domain/gemba-machine.ts';
import {
  ACTIVITY_LIMIT,
  TUNNEL_POLL_MS,
  TUNNEL_TIMEOUT_MS,
} from '../configuration/constraints.ts';
import type { DashboardTarget } from '../domain/models.ts';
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
  connect: (target: DashboardTarget) => Promise<TunnelConnectOutcome>;
  disconnect: (target?: DashboardTarget | null) => Promise<void>;
  send: (path: string, init?: RequestInit) => Promise<SendOutcome>;
  subscribeEvents: (
    sinceSeq: number,
    handlers: EventStreamHandlers,
    signal: AbortSignal,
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

export const createGembaClient = (deps: GembaClientDeps): GembaClient => {
  const timeoutMs = deps.timeoutMs ?? TUNNEL_TIMEOUT_MS;
  const pollMs = deps.pollMs ?? TUNNEL_POLL_MS;
  const sleep = deps.sleep ?? defaultSleep;
  const fetchFn = deps.fetchFn === undefined ? defaultFetch() : deps.fetchFn;

  let activeUrl: string | null = null;
  let activeToken: string | null = null;
  let activeTarget: DashboardTarget | null = null;
  let tunnelSupported: boolean | null = null;
  let streamController: AbortController | null = null;

  const abortStream = (): void => {
    if (streamController) {
      streamController.abort();
      streamController = null;
    }
  };

  const clearSession = (): void => {
    abortStream();
    activeUrl = null;
    activeToken = null;
    activeTarget = null;
  };

  const authHeaders = (extra?: HeadersInit): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (extra && typeof extra === 'object' && !Array.isArray(extra)) {
      Object.assign(headers, extra as Record<string, string>);
    }
    if (activeToken) {
      headers.Authorization = `Bearer ${activeToken}`;
    }
    return headers;
  };

  const connect = async (
    target: DashboardTarget,
  ): Promise<TunnelConnectOutcome> => {
    if (tunnelSupported === false) {
      return { status: 'unsupported' };
    }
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
        clearSession();
        return { status: 'no_daemon' };
      }
      if (
        parsed.state === 'connected' &&
        typeof parsed.url === 'string' &&
        parsed.url.length > 0 &&
        typeof parsed.token === 'string'
      ) {
        tunnelSupported = true;
        activeUrl = parsed.url.replace(/\/+$/, '');
        activeToken = parsed.token;
        activeTarget = {
          machine: target.machine ?? null,
          cwd: target.cwd ?? null,
        };
        const eventSeq =
          typeof parsed.eventSeq === 'number' &&
          Number.isFinite(parsed.eventSeq)
            ? parsed.eventSeq
            : 0;
        return { status: 'connected', url: activeUrl, eventSeq };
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
    const targetToClose = target ?? activeTarget;
    const shouldCloseTunnel =
      tunnelSupported === true && targetToClose !== null;
    clearSession();
    if (!shouldCloseTunnel || !targetToClose) return;
    try {
      await deps.execLocal(
        'gc',
        buildTunnelArgs('disconnect', targetToClose, deps.getMachines),
        {
          timeout: timeoutMs,
        },
      );
    } catch {
      return;
    }
  };

  const send = async (
    path: string,
    init: RequestInit = {},
  ): Promise<SendOutcome> => {
    if (!activeUrl || !fetchFn) {
      return {
        ok: false,
        recoverable: true,
        reason: 'Tunnel not connected',
      };
    }
    try {
      const response = await fetchFn(`${activeUrl}${path}`, {
        ...init,
        headers: authHeaders(init.headers),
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
    initialSeq: number,
    handlers: EventStreamHandlers,
    signal: AbortSignal,
  ): Promise<void> => {
    let cursorSeq = initialSeq;
    while (!signal.aborted && activeUrl) {
      const snap = await send(
        `/api/v1/snapshot?sinceSeq=${encodeURIComponent(String(cursorSeq))}&activityLimit=${encodeURIComponent(String(ACTIVITY_LIMIT))}`,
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
  ): Promise<void> => {
    if (!activeUrl || !activeToken || !fetchFn) return;
    abortStream();
    const localAbort = new AbortController();
    streamController = localAbort;
    const onParentAbort = () => localAbort.abort();
    signal.addEventListener('abort', onParentAbort, { once: true });

    let cursorSeq = sinceSeq;
    let bodyMissing = false;
    let lastFetchReason: string | null = null;
    const api = createCliFactoryClient({
      url: activeUrl,
      token: activeToken,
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
        await pollSnapshot(cursorSeq, handlers, localAbort.signal);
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
      if (streamController === localAbort) {
        streamController = null;
      }
    }
  };

  return {
    get connected() {
      return activeUrl !== null && activeToken !== null;
    },
    get url() {
      return activeUrl;
    },
    connect,
    disconnect,
    send,
    subscribeEvents,
  };
};
