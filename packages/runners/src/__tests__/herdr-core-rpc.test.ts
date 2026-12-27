import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createHerdrCoreRpcClient,
  HerdrCoreRpcError,
  type HerdrCoreRpcNotification,
  type HerdrCoreRpcTransport,
} from '../herdr-core-rpc.ts';

type FakeTransportController = {
  transport: HerdrCoreRpcTransport;
  sent: string[];
  emitLine: (line: string) => void;
  drop: () => void;
  closed: () => boolean;
};

const createFakeTransport = (): FakeTransportController => {
  const lineListeners = new Set<(line: string) => void>();
  const closeListeners = new Set<() => void>();
  const sent: string[] = [];
  let isClosed = false;

  return {
    transport: {
      write: (line) => {
        sent.push(line);
      },
      onLine: (listener) => {
        lineListeners.add(listener);
      },
      onClose: (listener) => {
        closeListeners.add(listener);
      },
      close: () => {
        isClosed = true;
      },
    },
    sent,
    emitLine: (line) => {
      for (const listener of lineListeners) listener(line);
    },
    drop: () => {
      isClosed = true;
      for (const listener of closeListeners) listener();
    },
    closed: () => isClosed,
  };
};

describe('herdr-core JSON-RPC client', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('multiplexes concurrent requests by numeric id and resolves out of order', async () => {
    const transports: FakeTransportController[] = [];
    const client = createHerdrCoreRpcClient({
      repoRoot: '/tmp',
      transport: () => {
        const ctrl = createFakeTransport();
        transports.push(ctrl);
        return ctrl.transport;
      },
    });

    const first = client.call<{ address: string }>('terminal.get', {
      terminal: 't1',
    });
    const second = client.call<{ address: string }>('terminal.get', {
      terminal: 't2',
    });

    expect(transports).toHaveLength(1);
    const req1 = JSON.parse(transports[0]!.sent[0]!) as {
      id: number;
      method: string;
    };
    const req2 = JSON.parse(transports[0]!.sent[1]!) as {
      id: number;
      method: string;
    };
    expect(req1.id).toBe(1);
    expect(req2.id).toBe(2);

    transports[0]!.emitLine(
      JSON.stringify({ jsonrpc: '2.0', id: 2, result: { address: 't2' } }),
    );
    transports[0]!.emitLine(
      JSON.stringify({ jsonrpc: '2.0', id: 1, result: { address: 't1' } }),
    );

    expect(await second).toEqual({ address: 't2' });
    expect(await first).toEqual({ address: 't1' });
    client.close();
  });

  it('rejects RPC error payloads with structured kind, code, message, and hint', async () => {
    const transports: FakeTransportController[] = [];
    const client = createHerdrCoreRpcClient({
      repoRoot: '/tmp',
      transport: () => {
        const ctrl = createFakeTransport();
        transports.push(ctrl);
        return ctrl.transport;
      },
    });

    const call = client.call('terminal.send', {
      terminal: 't7',
      text: 'ping',
      if: 'idle',
    });
    transports[0]!.emitLine(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        error: {
          code: -32010,
          message: 't7 is working, not idle',
          data: { hint: 'nothing was typed' },
        },
      }),
    );

    await expect(call).rejects.toBeInstanceOf(HerdrCoreRpcError);
    await expect(call).rejects.toMatchObject({
      kind: 'rpc',
      code: -32010,
      message: 't7 is working, not idle',
      hint: 'nothing was typed',
    });
    client.close();
  });

  it('times out pending requests with a timeout error', async () => {
    vi.useFakeTimers();
    const client = createHerdrCoreRpcClient({
      repoRoot: '/tmp',
      requestTimeoutMs: 50,
      transport: () => createFakeTransport().transport,
    });

    const pending = client.call('terminal.list');
    const assertion = expect(pending).rejects.toMatchObject({
      kind: 'timeout',
    });
    await vi.advanceTimersByTimeAsync(50);
    await assertion;
    client.close();
  });

  it('rejects in-flight requests on disconnect and ignores malformed lines', async () => {
    const transports: FakeTransportController[] = [];
    const client = createHerdrCoreRpcClient({
      repoRoot: '/tmp',
      transport: () => {
        const ctrl = createFakeTransport();
        transports.push(ctrl);
        return ctrl.transport;
      },
    });

    const pending = client.call('terminal.get', { terminal: 't1' });
    transports[0]!.emitLine('not-json{{{');
    transports[0]!.emitLine('[]');
    transports[0]!.emitLine(JSON.stringify({ jsonrpc: '2.0', id: 99 }));
    transports[0]!.drop();

    await expect(pending).rejects.toMatchObject({ kind: 'disconnected' });

    const next = client.call<{ ok: boolean }>('hello');
    expect(transports).toHaveLength(2);
    transports[1]!.emitLine(
      JSON.stringify({ jsonrpc: '2.0', id: 2, result: { ok: true } }),
    );
    expect(await next).toEqual({ ok: true });
    client.close();
  });

  it('delivers snapshots and notifications and reconnects with exponential backoff', async () => {
    vi.useFakeTimers();
    const transports: FakeTransportController[] = [];
    const snapshots: Array<{ seq: number; count: number }> = [];
    const notifications: HerdrCoreRpcNotification[] = [];
    let disconnects = 0;

    const client = createHerdrCoreRpcClient({
      repoRoot: '/tmp',
      transport: () => {
        const ctrl = createFakeTransport();
        transports.push(ctrl);
        return ctrl.transport;
      },
    });

    client.subscribe(
      { genba: 'true' },
      {
        onSnapshot: (seq, terminals) => {
          snapshots.push({ seq, count: terminals.length });
        },
        onNotification: (notification) => {
          notifications.push(notification);
        },
        onDisconnect: () => {
          disconnects += 1;
        },
      },
    );

    expect(transports).toHaveLength(1);
    expect(JSON.parse(transports[0]!.sent[0]!)).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'events.subscribe',
      params: { labels: { genba: 'true' } },
    });

    transports[0]!.emitLine(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        result: { seq: 5, terminals: [{ address: 't1' }], channel: null },
      }),
    );
    transports[0]!.emitLine(
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'event',
        params: { seq: 6, type: 'status', terminal: 't1' },
      }),
    );
    transports[0]!.emitLine(
      JSON.stringify({ jsonrpc: '2.0', method: 'missed' }),
    );
    transports[0]!.emitLine(
      JSON.stringify({ jsonrpc: '2.0', method: 'heartbeat' }),
    );

    expect(snapshots).toEqual([{ seq: 5, count: 1 }]);
    expect(notifications.map((n) => n.method)).toEqual([
      'event',
      'missed',
      'heartbeat',
    ]);

    transports[0]!.drop();
    expect(disconnects).toBe(1);
    expect(client.isEventsConnected()).toBe(false);
    await vi.advanceTimersByTimeAsync(99);
    expect(transports).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(transports).toHaveLength(2);

    transports[1]!.drop();
    await vi.advanceTimersByTimeAsync(199);
    expect(transports).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(transports).toHaveLength(3);

    transports[2]!.emitLine(
      JSON.stringify({ jsonrpc: '2.0', method: 'heartbeat' }),
    );
    transports[2]!.drop();
    await vi.advanceTimersByTimeAsync(99);
    expect(transports).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(transports).toHaveLength(4);

    client.stopEvents();
    expect(transports[3]!.closed()).toBe(true);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(transports).toHaveLength(4);
    client.close();
  });

  it('closes cleanly when abort signal fires and rejects subsequent calls', async () => {
    const controller = new AbortController();
    const transports: FakeTransportController[] = [];
    const client = createHerdrCoreRpcClient({
      repoRoot: '/tmp',
      signal: controller.signal,
      transport: () => {
        const ctrl = createFakeTransport();
        transports.push(ctrl);
        return ctrl.transport;
      },
    });

    const pending = client.call('terminal.list');
    controller.abort();

    await expect(pending).rejects.toMatchObject({ kind: 'closed' });
    await expect(client.call('terminal.list')).rejects.toMatchObject({
      kind: 'closed',
    });
    expect(transports[0]!.closed()).toBe(true);
  });

  it('does not reset reconnect backoff on arbitrary JSON objects', async () => {
    vi.useFakeTimers();
    const transports: FakeTransportController[] = [];
    const client = createHerdrCoreRpcClient({
      repoRoot: '/tmp',
      transport: () => {
        const ctrl = createFakeTransport();
        transports.push(ctrl);
        return ctrl.transport;
      },
    });

    client.subscribe(
      { genba: 'true' },
      {
        onSnapshot: () => undefined,
        onNotification: () => undefined,
      },
    );

    transports[0]!.drop();
    await vi.advanceTimersByTimeAsync(100);
    expect(transports).toHaveLength(2);

    transports[1]!.emitLine('{}');
    transports[1]!.emitLine(JSON.stringify({ foo: 'bar' }));
    transports[1]!.drop();
    await vi.advanceTimersByTimeAsync(199);
    expect(transports).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(transports).toHaveLength(3);

    client.close();
  });

  it('disconnects and schedules reconnect when events.subscribe returns an RPC error', async () => {
    vi.useFakeTimers();
    const transports: FakeTransportController[] = [];
    let disconnects = 0;
    const client = createHerdrCoreRpcClient({
      repoRoot: '/tmp',
      transport: () => {
        const ctrl = createFakeTransport();
        transports.push(ctrl);
        return ctrl.transport;
      },
    });

    client.subscribe(
      { genba: 'true' },
      {
        onSnapshot: () => undefined,
        onNotification: () => undefined,
        onDisconnect: () => {
          disconnects += 1;
        },
      },
    );

    expect(client.isEventsConnected()).toBe(true);
    transports[0]!.emitLine(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        error: { code: -32000, message: 'subscribe failed' },
      }),
    );

    expect(client.isEventsConnected()).toBe(false);
    expect(transports[0]!.closed()).toBe(true);
    expect(disconnects).toBe(1);

    await vi.advanceTimersByTimeAsync(99);
    expect(transports).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(transports).toHaveLength(2);

    client.close();
  });
});
