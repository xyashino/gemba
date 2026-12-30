import { describe, expect, it, vi } from 'vitest';
import type { ExecResult } from 'herdr';
import { createGenbaClient } from '../integration/genba-client.ts';

const ok = (body: unknown): ExecResult => ({
  code: 0,
  stdout: typeof body === 'string' ? body : JSON.stringify(body),
  stderr: '',
});

const fail = (stderr: string, code = 1): ExecResult => ({
  code,
  stdout: '',
  stderr,
});

describe('genba client', () => {
  it('connects via tunnel, keeps token in memory, sends bearer header, and disconnects cleanly', async () => {
    const execLocal = vi
      .fn()
      .mockResolvedValueOnce(
        ok({
          state: 'connected',
          url: 'http://127.0.0.1:41234/',
          localPort: 41234,
          remotePort: 4200,
          token: 'secret-token-xyz',
          eventSeq: 7,
        }),
      )
      .mockResolvedValueOnce(ok({ state: 'disconnected', targetKey: 'k' }));
    const fetchFn = vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const client = createGenbaClient({ execLocal, fetchFn });

    const outcome = await client.connect({ machine: 'vps-1', cwd: '/srv/app' });
    expect(outcome).toEqual({
      status: 'connected',
      url: 'http://127.0.0.1:41234',
      eventSeq: 7,
    });
    expect(JSON.stringify(outcome)).not.toContain('secret-token-xyz');
    expect(client.connected).toBe(true);
    expect(execLocal).toHaveBeenCalledWith(
      'genba',
      ['tunnel', 'connect', '--ssh', 'vps-1', '--cwd', '/srv/app', '--json'],
      expect.any(Object),
    );

    const sent = await client.send('/api/v1/snapshot');
    expect(sent).toEqual({ ok: true, status: 200, body: '{"ok":true}' });
    expect(fetchFn).toHaveBeenCalledWith(
      'http://127.0.0.1:41234/api/v1/snapshot',
      expect.objectContaining({
        headers: { Authorization: 'Bearer secret-token-xyz' },
      }),
    );

    await client.disconnect();
    expect(client.connected).toBe(false);
    expect(execLocal).toHaveBeenCalledWith(
      'genba',
      ['tunnel', 'disconnect', '--ssh', 'vps-1', '--cwd', '/srv/app', '--json'],
      expect.any(Object),
    );
  });

  it('reports no_daemon when tunnel discovery finds no running factory', async () => {
    const execLocal = vi.fn(async () =>
      ok({ state: 'no_daemon', repoRoot: '/srv/app' }),
    );
    const client = createGenbaClient({ execLocal, fetchFn: null });

    const outcome = await client.connect({ machine: null, cwd: '/srv/app' });
    expect(outcome).toEqual({ status: 'no_daemon' });
    expect(client.connected).toBe(false);
  });

  it('uses shared machine target host instead of alias when connecting tunnel', async () => {
    const execLocal = vi
      .fn()
      .mockResolvedValueOnce(
        ok({
          state: 'connected',
          url: 'http://127.0.0.1:41234',
          localPort: 41234,
          remotePort: 4200,
          token: 'tok',
          eventSeq: 3,
        }),
      )
      .mockResolvedValueOnce(ok({ state: 'disconnected', targetKey: 'k' }));
    const client = createGenbaClient({
      execLocal,
      fetchFn: null,
      getMachines: () => [
        {
          name: 'genba_1',
          target: 'factory@198.51.100.10',
          state: 'connected',
          hasGenba: true,
        },
      ],
    });

    const outcome = await client.connect({
      machine: 'genba_1',
      cwd: '/home/factory/genba',
    });
    expect(outcome.status).toBe('connected');
    expect(execLocal).toHaveBeenNthCalledWith(
      1,
      'genba',
      [
        'tunnel',
        'connect',
        '--ssh',
        'factory@198.51.100.10',
        '--cwd',
        '/home/factory/genba',
        '--json',
      ],
      expect.any(Object),
    );
    await client.disconnect();
    expect(execLocal).toHaveBeenNthCalledWith(
      2,
      'genba',
      [
        'tunnel',
        'disconnect',
        '--ssh',
        'factory@198.51.100.10',
        '--cwd',
        '/home/factory/genba',
        '--json',
      ],
      expect.any(Object),
    );
  });

  it('falls back to unsupported when older genba binary lacks tunnel command', async () => {
    const execLocal = vi.fn(async () => fail('Unknown command: tunnel', 2));
    const client = createGenbaClient({ execLocal, fetchFn: null });

    expect(await client.connect({ machine: null, cwd: '/repo' })).toEqual({
      status: 'unsupported',
    });
    expect(await client.connect({ machine: null, cwd: '/repo' })).toEqual({
      status: 'unsupported',
    });
    expect(execLocal).toHaveBeenCalledTimes(1);
  });

  it('marks 401 and network errors as recoverable', async () => {
    const execLocal = vi.fn(async () =>
      ok({
        state: 'connected',
        url: 'http://127.0.0.1:41234',
        token: 'tok',
        eventSeq: 1,
      }),
    );
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(new Response('unauthorized', { status: 401 }))
      .mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const client = createGenbaClient({ execLocal, fetchFn });
    await client.connect({ machine: null, cwd: '/repo' });

    const authErr = await client.send('/api/v1/snapshot');
    expect(authErr).toEqual({
      ok: false,
      recoverable: true,
      reason: 'Unauthorized (401)',
    });

    const netErr = await client.send('/api/v1/snapshot');
    expect(netErr).toEqual({
      ok: false,
      recoverable: true,
      reason: 'ECONNREFUSED',
    });
  });

  it('streams SSE events and extracts seq from id headers', async () => {
    const execLocal = vi.fn(async () =>
      ok({
        state: 'connected',
        url: 'http://127.0.0.1:41234',
        token: 'tok',
        eventSeq: 1,
      }),
    );
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'id: 42\ndata: {"type":"agent","at":"2026-12-29T10:00:00.000Z","order":"add-login","detail":"thinking"}\n\n',
          ),
        );
        controller.close();
      },
    });
    const fetchFn = vi.fn(
      async () =>
        new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
    );
    const client = createGenbaClient({ execLocal, fetchFn });
    await client.connect({ machine: null, cwd: '/repo' });

    const onEvent = vi.fn();
    const onRecoverableError = vi.fn();
    const abort = new AbortController();
    await client.subscribeEvents(
      1,
      { onEvent, onRecoverableError },
      abort.signal,
    );

    expect(onEvent).toHaveBeenCalledWith(42, {
      type: 'agent',
      at: '2026-12-29T10:00:00.000Z',
      order: 'add-login',
      detail: 'thinking',
    });
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it('falls back to loopback snapshot polling when streaming body reader is absent', async () => {
    const execLocal = vi.fn(async () =>
      ok({
        state: 'connected',
        url: 'http://127.0.0.1:41234',
        token: 'tok',
        eventSeq: 1,
      }),
    );
    const abort = new AbortController();
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce({ status: 200, ok: true, body: null })
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ seq: 3, unchanged: true }), {
          status: 200,
        }),
      );
    const sleep = vi.fn(async () => {
      abort.abort();
    });
    const client = createGenbaClient({ execLocal, fetchFn, sleep });
    await client.connect({ machine: null, cwd: '/repo' });

    const onSnapshot = vi.fn();
    const onRecoverableError = vi.fn();
    await client.subscribeEvents(
      1,
      { onEvent: vi.fn(), onSnapshot, onRecoverableError },
      abort.signal,
    );

    expect(onSnapshot).toHaveBeenCalledWith(
      JSON.stringify({ seq: 3, unchanged: true }),
    );
    expect(onRecoverableError).not.toHaveBeenCalled();
  });
});
