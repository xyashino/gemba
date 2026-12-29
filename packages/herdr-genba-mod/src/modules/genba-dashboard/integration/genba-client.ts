import type { ExecOptions, ExecResult } from 'herdr';
import {
  TUNNEL_POLL_MS,
  TUNNEL_TIMEOUT_MS,
} from '../configuration/constraints.ts';
import type { DashboardTarget } from '../domain/models.ts';
import { isSnapshotUnsupported, parseJson } from './mappers.ts';

const RECOVERABLE_ERROR_RE = /401|unauthori|econnrefused|connection refused/i;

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

export type GenbaClient = {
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

export type GenbaClientDeps = {
  execLocal: LocalExecFn;
  fetchFn?: FetchLike | null;
  pollMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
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

const buildTunnelArgs = (
  subcommand: 'connect' | 'disconnect',
  target: DashboardTarget,
): string[] => {
  const args = ['tunnel', subcommand];
  if (target.machine) args.push('--ssh', target.machine);
  if (target.cwd) args.push('--cwd', target.cwd);
  args.push('--json');
  return args;
};

const isRecoverableMessage = (msg: string): boolean =>
  RECOVERABLE_ERROR_RE.test(msg);

const parseSsePayload = (
  chunk: string,
): { seq: number | null; event: unknown }[] => {
  const out: { seq: number | null; event: unknown }[] = [];
  for (const line of chunk.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const raw = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
    if (!raw || raw.startsWith(':')) continue;
    const parsed = parseJson<unknown>(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      continue;
    }
    const obj = parsed as Record<string, unknown>;
    const seq =
      typeof obj.seq === 'number' && Number.isFinite(obj.seq) ? obj.seq : null;
    out.push({ seq, event: parsed });
  }
  return out;
};

export const createGenbaClient = (deps: GenbaClientDeps): GenbaClient => {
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
        'genba',
        buildTunnelArgs('connect', target),
        { timeout: timeoutMs },
      );
      if (res.code !== 0) {
        if (isSnapshotUnsupported(res.code, res.stdout, res.stderr)) {
          tunnelSupported = false;
          return { status: 'unsupported' };
        }
        const message =
          `${res.stderr}${res.stdout}`.trim() ||
          `genba tunnel connect exited ${res.code}`;
        return { status: 'error', message };
      }
      const parsed = parseJson<RawTunnelResponse>(res.stdout);
      if (!parsed || typeof parsed !== 'object') {
        return {
          status: 'error',
          message: 'Failed to parse genba tunnel connect --json output',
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
        message: 'Unexpected genba tunnel connect response',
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
        'genba',
        buildTunnelArgs('disconnect', targetToClose),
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

  const subscribeEvents = async (
    sinceSeq: number,
    handlers: EventStreamHandlers,
    signal: AbortSignal,
  ): Promise<void> => {
    if (!activeUrl || !fetchFn) return;
    abortStream();
    const localAbort = new AbortController();
    streamController = localAbort;
    const onParentAbort = () => localAbort.abort();
    signal.addEventListener('abort', onParentAbort, { once: true });

    let cursorSeq = sinceSeq;
    try {
      const response = await fetchFn(
        `${activeUrl}/api/v1/events?since=${encodeURIComponent(String(cursorSeq))}`,
        {
          method: 'GET',
          headers: authHeaders({ Accept: 'text/event-stream' }),
          signal: localAbort.signal,
        },
      );
      if (localAbort.signal.aborted) return;
      if (response.status === 401) {
        handlers.onRecoverableError('Unauthorized (401)');
        return;
      }
      const reader = response.body?.getReader?.();
      if (response.ok && reader) {
        const decoder = new TextDecoder();
        let buffer = '';
        while (!localAbort.signal.aborted) {
          const { done, value } = await reader.read();
          if (done || localAbort.signal.aborted) break;
          buffer += decoder.decode(value, { stream: true });
          const splitIndex = buffer.lastIndexOf('\n');
          if (splitIndex < 0) continue;
          const chunk = buffer.slice(0, splitIndex + 1);
          buffer = buffer.slice(splitIndex + 1);
          for (const item of parseSsePayload(chunk)) {
            if (item.seq !== null) cursorSeq = Math.max(cursorSeq, item.seq);
            handlers.onEvent(item.seq, item.event);
          }
        }
        return;
      }
      while (!localAbort.signal.aborted && activeUrl) {
        const snap = await send(
          `/api/v1/snapshot?sinceSeq=${encodeURIComponent(String(cursorSeq))}`,
        );
        if (localAbort.signal.aborted) return;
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
        await sleep(pollMs, localAbort.signal);
      }
    } catch (err) {
      if (localAbort.signal.aborted) return;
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
