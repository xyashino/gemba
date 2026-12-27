import { spawn } from 'node:child_process';

const HC = 'hc';
const JSON_RPC_VERSION = '2.0';
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
const RECONNECT_BASE_MS = 100;
const RECONNECT_MAX_MS = 2_000;

export type HerdrCoreRpcErrorKind =
  'rpc' | 'timeout' | 'disconnected' | 'closed' | 'protocol';

export type HerdrCoreRpcErrorShape = {
  kind: HerdrCoreRpcErrorKind;
  code?: number;
  message: string;
  hint?: string;
  data?: unknown;
};

export type HerdrCoreRpcTransport = {
  write: (line: string) => void;
  onLine: (listener: (line: string) => void) => void;
  onClose: (listener: () => void) => void;
  close: () => void;
};

export type HerdrCoreRpcTransportFactory = () => HerdrCoreRpcTransport;

export type HerdrCoreRpcNotification = {
  method: string;
  params?: Record<string, unknown>;
};

export type HerdrCoreEventHandlers = {
  onSnapshot: (seq: number, terminals: readonly unknown[]) => void;
  onNotification: (notification: HerdrCoreRpcNotification) => void;
  onDisconnect?: () => void;
};

export type HerdrCoreRpcOptions = {
  repoRoot: string;
  transport?: HerdrCoreRpcTransportFactory;
  requestTimeoutMs?: number;
  signal?: AbortSignal;
};

export type HerdrCoreRpcClient = {
  call: <T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
  ) => Promise<T>;
  subscribe: (
    labels: Record<string, string>,
    handlers: HerdrCoreEventHandlers,
  ) => void;
  stopEvents: () => void;
  isEventsConnected: () => boolean;
  close: () => void;
};

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: HerdrCoreRpcError) => void;
  timer: ReturnType<typeof setTimeout>;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseJsonObject = (line: string): Record<string, unknown> | undefined => {
  const trimmed = line.trim();
  if (trimmed.length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const rpcErrorFromPayload = (value: unknown): HerdrCoreRpcError => {
  if (!isRecord(value)) {
    return new HerdrCoreRpcError({
      kind: 'protocol',
      message: 'malformed JSON-RPC error response',
    });
  }
  const code =
    typeof value['code'] === 'number' && Number.isFinite(value['code'])
      ? value['code']
      : undefined;
  const message =
    typeof value['message'] === 'string' && value['message'].length > 0
      ? value['message']
      : 'JSON-RPC error';
  const data = value['data'];
  const hint =
    isRecord(data) && typeof data['hint'] === 'string'
      ? data['hint']
      : undefined;
  return new HerdrCoreRpcError({
    kind: 'rpc',
    ...(code !== undefined ? { code } : {}),
    message,
    ...(hint !== undefined ? { hint } : {}),
    ...(data !== undefined ? { data } : {}),
  });
};

const defaultHcTransport = (repoRoot: string): HerdrCoreRpcTransport => {
  const child = spawn(HC, ['connect'], {
    cwd: repoRoot,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lineListeners = new Set<(line: string) => void>();
  const closeListeners = new Set<() => void>();
  let buffer = '';
  let closed = false;

  const notifyClose = (): void => {
    if (closed) return;
    closed = true;
    for (const listener of closeListeners) listener();
  };

  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    if (closed) return;
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.length === 0) continue;
      for (const listener of lineListeners) listener(trimmed);
    }
  });
  child.stdin?.on('error', notifyClose);
  child.once('error', notifyClose);
  child.once('close', notifyClose);

  return {
    write: (line) => {
      if (closed || child.stdin === null || child.stdin.destroyed) {
        notifyClose();
        return;
      }
      try {
        child.stdin.write(`${line}\n`);
      } catch {
        notifyClose();
      }
    },
    onLine: (listener) => {
      lineListeners.add(listener);
    },
    onClose: (listener) => {
      closeListeners.add(listener);
    },
    close: () => {
      if (closed) return;
      closed = true;
      child.stdout?.removeAllListeners('data');
      child.stdin?.removeAllListeners('error');
      child.stdin?.on('error', () => {});
      child.removeAllListeners('error');
      child.removeAllListeners('close');
      child.on('error', () => {});
      child.stdin?.end();
      child.kill('SIGTERM');
    },
  };
};

export class HerdrCoreRpcError extends Error {
  readonly kind: HerdrCoreRpcErrorKind;
  readonly code?: number;
  readonly hint?: string;
  readonly data?: unknown;

  constructor(shape: HerdrCoreRpcErrorShape) {
    super(shape.message);
    this.name = 'HerdrCoreRpcError';
    this.kind = shape.kind;
    this.code = shape.code;
    this.hint = shape.hint;
    this.data = shape.data;
  }
}

export const createHerdrCoreRpcClient = (
  options: HerdrCoreRpcOptions,
): HerdrCoreRpcClient => {
  const openTransport =
    options.transport ?? (() => defaultHcTransport(options.repoRoot));
  const defaultTimeoutMs =
    options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const pending = new Map<number, PendingRequest>();

  let rpcTransport: HerdrCoreRpcTransport | undefined;
  let nextId = 1;
  let closed = false;

  let eventsTransport: HerdrCoreRpcTransport | undefined;
  let eventsConnected = false;
  let eventsStopped = true;
  let subscription:
    | { labels: Record<string, string>; handlers: HerdrCoreEventHandlers }
    | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectAttempts = 0;

  const rejectAllPending = (
    kind: 'disconnected' | 'closed',
    message: string,
  ): void => {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.reject(new HerdrCoreRpcError({ kind, message }));
    }
  };

  const handleRpcLine = (line: string): void => {
    const msg = parseJsonObject(line);
    if (msg === undefined) return;
    const id = msg['id'];
    if (typeof id !== 'number' || !Number.isInteger(id)) return;
    const entry = pending.get(id);
    if (entry === undefined) return;
    clearTimeout(entry.timer);
    pending.delete(id);
    if ('error' in msg && msg['error'] !== undefined) {
      entry.reject(rpcErrorFromPayload(msg['error']));
      return;
    }
    entry.resolve(msg['result']);
  };

  const ensureRpcTransport = (): HerdrCoreRpcTransport => {
    if (rpcTransport !== undefined) return rpcTransport;
    const transport = openTransport();
    rpcTransport = transport;
    transport.onLine(handleRpcLine);
    transport.onClose(() => {
      if (rpcTransport !== transport) return;
      rpcTransport = undefined;
      rejectAllPending('disconnected', 'hc connect closed');
    });
    return transport;
  };

  const clearReconnect = (): void => {
    if (reconnectTimer !== undefined) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
  };

  const scheduleReconnect = (): void => {
    if (
      closed ||
      eventsStopped ||
      options.signal?.aborted ||
      subscription === undefined
    ) {
      return;
    }
    if (reconnectTimer !== undefined) return;
    const delay = Math.min(
      RECONNECT_BASE_MS * 2 ** reconnectAttempts,
      RECONNECT_MAX_MS,
    );
    reconnectAttempts += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      openEventsTransport();
    }, delay);
  };

  const dropEventsTransport = (
    transport: HerdrCoreRpcTransport | undefined,
  ): void => {
    if (transport === undefined || eventsTransport !== transport) return;
    eventsTransport = undefined;
    eventsConnected = false;
    transport.close();
    subscription?.handlers.onDisconnect?.();
    scheduleReconnect();
  };

  const handleEventsLine = (line: string): void => {
    const msg = parseJsonObject(line);
    if (msg === undefined) return;

    if (subscription === undefined) return;
    const { handlers } = subscription;

    if (msg['id'] === 1 && 'error' in msg && msg['error'] !== undefined) {
      dropEventsTransport(eventsTransport);
      return;
    }

    if (msg['id'] === 1 && isRecord(msg['result'])) {
      const result = msg['result'];
      if (
        typeof result['seq'] === 'number' &&
        Array.isArray(result['terminals'])
      ) {
        reconnectAttempts = 0;
        handlers.onSnapshot(result['seq'], result['terminals']);
        return;
      }
    }

    if (
      typeof msg['seq'] === 'number' &&
      Array.isArray(msg['terminals']) &&
      msg['method'] === undefined
    ) {
      reconnectAttempts = 0;
      handlers.onSnapshot(msg['seq'], msg['terminals']);
      return;
    }

    if (typeof msg['method'] === 'string') {
      reconnectAttempts = 0;
      handlers.onNotification({
        method: msg['method'],
        ...(isRecord(msg['params']) ? { params: msg['params'] } : {}),
      });
    }
  };

  const openEventsTransport = (): void => {
    if (
      closed ||
      eventsStopped ||
      options.signal?.aborted ||
      subscription === undefined
    ) {
      return;
    }
    if (eventsTransport !== undefined) return;
    clearReconnect();
    let transport: HerdrCoreRpcTransport;
    try {
      transport = openTransport();
    } catch {
      eventsConnected = false;
      subscription.handlers.onDisconnect?.();
      scheduleReconnect();
      return;
    }
    eventsTransport = transport;
    eventsConnected = true;
    transport.onLine(handleEventsLine);
    transport.onClose(() => {
      if (eventsTransport !== transport) return;
      eventsTransport = undefined;
      eventsConnected = false;
      subscription?.handlers.onDisconnect?.();
      scheduleReconnect();
    });
    const subscribeMsg = JSON.stringify({
      jsonrpc: JSON_RPC_VERSION,
      id: 1,
      method: 'events.subscribe',
      params: { labels: subscription.labels },
    });
    transport.write(subscribeMsg);
  };

  const stopEvents = (): void => {
    eventsStopped = true;
    subscription = undefined;
    clearReconnect();
    const transport = eventsTransport;
    eventsTransport = undefined;
    eventsConnected = false;
    transport?.close();
    if (pending.size === 0 && rpcTransport !== undefined) {
      const idleRpc = rpcTransport;
      rpcTransport = undefined;
      idleRpc.close();
    }
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    stopEvents();
    const transport = rpcTransport;
    rpcTransport = undefined;
    transport?.close();
    rejectAllPending('closed', 'hc connect client closed');
  };

  if (options.signal !== undefined) {
    if (options.signal.aborted) {
      closed = true;
    } else {
      options.signal.addEventListener('abort', close, { once: true });
    }
  }

  return {
    call: <T = unknown>(
      method: string,
      params?: Record<string, unknown>,
      timeoutMs = defaultTimeoutMs,
    ): Promise<T> => {
      if (closed || options.signal?.aborted) {
        return Promise.reject(
          new HerdrCoreRpcError({
            kind: 'closed',
            message: 'hc connect client closed',
          }),
        );
      }
      let transport: HerdrCoreRpcTransport;
      try {
        transport = ensureRpcTransport();
      } catch (error) {
        return Promise.reject(
          new HerdrCoreRpcError({
            kind: 'disconnected',
            message:
              error instanceof Error ? error.message : 'failed to open hc',
          }),
        );
      }
      const id = nextId;
      nextId += 1;
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(
            new HerdrCoreRpcError({
              kind: 'timeout',
              message: `hc RPC timeout after ${timeoutMs}ms: ${method}`,
            }),
          );
        }, timeoutMs);
        pending.set(id, {
          resolve: resolve as (value: unknown) => void,
          reject,
          timer,
        });
        const payload = JSON.stringify({
          jsonrpc: JSON_RPC_VERSION,
          id,
          method,
          ...(params !== undefined ? { params } : {}),
        });
        transport.write(payload);
      });
    },
    subscribe: (labels, handlers) => {
      if (closed || options.signal?.aborted) return;
      subscription = { labels, handlers };
      eventsStopped = false;
      openEventsTransport();
    },
    stopEvents,
    isEventsConnected: () => eventsConnected,
    close,
  };
};
