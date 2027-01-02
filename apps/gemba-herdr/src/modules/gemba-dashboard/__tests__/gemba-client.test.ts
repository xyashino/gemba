import { describe, expect, it, vi } from 'vitest';
import type { ExecResult } from 'herdr';
import { createGembaClient } from '../integration/gemba-client.ts';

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

describe('gemba client', () => {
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
    const client = createGembaClient({ execLocal, fetchFn });

    const outcome = await client.connect({ machine: 'vps-1', cwd: '/srv/app' });
    expect(outcome).toEqual({
      status: 'connected',
      url: 'http://127.0.0.1:41234',
      eventSeq: 7,
    });
    expect(JSON.stringify(outcome)).not.toContain('secret-token-xyz');
    expect(client.connected).toBe(true);
    expect(execLocal).toHaveBeenCalledWith(
      'gc',
      ['tunnel', 'connect', '--ssh', 'vps-1', '--json'],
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
      'gc',
      ['tunnel', 'disconnect', '--ssh', 'vps-1', '--json'],
      expect.any(Object),
    );
  });

  it('reports no_daemon when tunnel discovery finds no running factory', async () => {
    const execLocal = vi.fn(async () =>
      ok({ state: 'no_daemon', repoRoot: '/srv/app' }),
    );
    const client = createGembaClient({ execLocal, fetchFn: null });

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
    const client = createGembaClient({
      execLocal,
      fetchFn: null,
      getMachines: () => [
        {
          name: 'gemba_1',
          target: 'factory@198.51.100.10',
          state: 'connected',
          hasGemba: true,
        },
      ],
    });

    const outcome = await client.connect({
      machine: 'gemba_1',
      cwd: '/home/factory/gemba',
    });
    expect(outcome.status).toBe('connected');
    expect(execLocal).toHaveBeenNthCalledWith(
      1,
      'gc',
      ['tunnel', 'connect', '--ssh', 'factory@198.51.100.10', '--json'],
      expect.any(Object),
    );
    await client.disconnect();
    expect(execLocal).toHaveBeenNthCalledWith(
      2,
      'gc',
      ['tunnel', 'disconnect', '--ssh', 'factory@198.51.100.10', '--json'],
      expect.any(Object),
    );
  });

  it('falls back to unsupported when older gemba binary lacks tunnel command', async () => {
    const execLocal = vi.fn(async () => fail('Unknown command: tunnel', 2));
    const client = createGembaClient({ execLocal, fetchFn: null });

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
    const client = createGembaClient({ execLocal, fetchFn });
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
    const client = createGembaClient({ execLocal, fetchFn });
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
    const client = createGembaClient({ execLocal, fetchFn, sleep });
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

  it('maintains independent endpoints, tokens, and SSE streams for multiple machines', async () => {
    const execLocal = vi.fn(async (_cmd: string, args: readonly string[]) => {
      if (args[1] === 'disconnect') {
        return ok({ state: 'disconnected', targetKey: 'k' });
      }
      if (args.some((arg) => arg.toLowerCase() === 'vps-1')) {
        return ok({
          state: 'connected',
          url: 'http://127.0.0.1:41001',
          token: 'tok-vps-1',
          eventSeq: 10,
        });
      }
      if (args.includes('vps-2')) {
        return ok({
          state: 'connected',
          url: 'http://127.0.0.1:41002',
          token: 'tok-vps-2',
          eventSeq: 20,
        });
      }
      return ok({
        state: 'connected',
        url: 'http://127.0.0.1:41000',
        token: 'tok-local',
        eventSeq: 5,
      });
    });
    const fetchFn = vi.fn(async (input: string, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>)?.Authorization;
      return new Response(JSON.stringify({ input, auth }), { status: 200 });
    });
    const client = createGembaClient({ execLocal, fetchFn });

    await client.connect({ machine: null, cwd: '/local' });
    await client.connect({ machine: 'VPS-1', cwd: '/srv/1' });
    await client.connect({ machine: 'vps-2', cwd: '/srv/2' });

    expect(client.connectedFor?.('local')).toBe(true);
    expect(client.connectedFor?.('vps-1')).toBe(true);
    expect(client.connectedFor?.('vps-2')).toBe(true);
    expect(client.urlFor?.('local')).toBe('http://127.0.0.1:41000');
    expect(client.urlFor?.('vps-1')).toBe('http://127.0.0.1:41001');
    expect(client.urlFor?.('vps-2')).toBe('http://127.0.0.1:41002');

    const localRes = await client.send('/api/v1/health', {}, 'local');
    const vps1Res = await client.send('/api/v1/health', {}, 'vps-1');
    expect(localRes.ok && JSON.parse(localRes.body).auth).toBe(
      'Bearer tok-local',
    );
    expect(vps1Res.ok && JSON.parse(vps1Res.body).auth).toBe(
      'Bearer tok-vps-1',
    );

    await client.disconnect({ machine: 'vps-1', cwd: '/srv/1' });
    expect(client.connectedFor?.('vps-1')).toBe(false);
    expect(client.connectedFor?.('local')).toBe(true);
    expect(client.connectedFor?.('vps-2')).toBe(true);
  });
});
