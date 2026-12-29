import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SseEventFrame } from '@repo/contracts/events.contract';
import { runEventsWait } from '../cli/commands/events.ts';
import type { CliDeps } from '../cli/context.ts';
import { CliError } from '../cli/context.ts';
import { EXIT } from '../domain/exit-codes.ts';

const state = vi.hoisted(() => ({
  eventSeq: 10,
  sinceArgs: [] as Array<number | undefined>,
  stream: async function* (
    _signal: AbortSignal,
    _options?: { since?: number },
  ): AsyncIterable<SseEventFrame> {
    yield* [];
  },
}));

vi.mock('../cli/daemon-link.ts', () => ({
  requireDaemon: async () => ({
    api: {
      events: {
        stream: (signal: AbortSignal, options?: { since?: number }) => {
          state.sinceArgs.push(options?.since);
          return state.stream(signal, options);
        },
      },
    },
    health: {
      code: 200,
      repoRoot: '/tmp/repo',
      pid: 42,
      eventSeq: state.eventSeq,
      desired: 0,
      crashLoop: false,
      cells: [],
    },
  }),
}));

const makeDeps = (
  out: string[] = [],
  overrides: Partial<CliDeps> = {},
): CliDeps => ({
  cwd: '/tmp/repo',
  port: 7072,
  selfCommand: [],
  version: null,
  buildCommit: null,
  sourceDir: null,
  binaryPath: 'genba',
  git: {} as CliDeps['git'],
  process: {} as CliDeps['process'],
  catalog: {} as CliDeps['catalog'],
  forgeOf: () => {
    throw new Error('unused');
  },
  out: (text) => out.push(text),
  err: () => undefined,
  ...overrides,
});

afterEach(() => {
  state.eventSeq = 10;
  state.sinceArgs = [];
  state.stream = async function* () {
    yield* [];
  };
});

describe('genba events wait', () => {
  it('returns replayed events immediately and respects --max', async () => {
    const out: string[] = [];
    state.stream = async function* () {
      yield {
        seq: 11,
        data: { type: 'order', at: '2026-12-29T10:00:00.000Z', order: 'a' },
      };
      yield {
        seq: 12,
        data: { type: 'order', at: '2026-12-29T10:00:01.000Z', order: 'b' },
      };
      yield {
        seq: 13,
        data: { type: 'order', at: '2026-12-29T10:00:02.000Z', order: 'c' },
      };
    };

    const code = await runEventsWait(makeDeps(out), {
      since: '10',
      max: '2',
      timeout: '1000',
      json: true,
    });

    expect(code).toBe(EXIT.ok);
    expect(state.sinceArgs).toEqual([10]);
    expect(JSON.parse(out.join('\n'))).toEqual({
      seq: 12,
      timedOut: false,
      events: [
        {
          seq: 11,
          event: { type: 'order', at: '2026-12-29T10:00:00.000Z', order: 'a' },
        },
        {
          seq: 12,
          event: { type: 'order', at: '2026-12-29T10:00:01.000Z', order: 'b' },
        },
      ],
    });
  });

  it('waits for live event, coalesces nearby events, and uses health.eventSeq as default', async () => {
    const out: string[] = [];
    state.eventSeq = 5;
    state.stream = async function* (signal) {
      yield {
        seq: 6,
        data: { type: 'job_started', at: '2026-12-29T10:00:00.000Z' },
      };
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (!signal.aborted) {
        yield {
          seq: 7,
          data: { type: 'job_finished', at: '2026-12-29T10:00:01.000Z' },
        };
      }
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
    };

    const code = await runEventsWait(makeDeps(out), {
      timeout: '1000',
      json: true,
    });

    expect(code).toBe(EXIT.ok);
    expect(state.sinceArgs).toEqual([5]);
    expect(JSON.parse(out.join('\n'))).toEqual({
      seq: 7,
      timedOut: false,
      events: [
        {
          seq: 6,
          event: { type: 'job_started', at: '2026-12-29T10:00:00.000Z' },
        },
        {
          seq: 7,
          event: { type: 'job_finished', at: '2026-12-29T10:00:01.000Z' },
        },
      ],
    });
  });

  it('exits 0 with timedOut true when no events arrive before timeout', async () => {
    const out: string[] = [];
    state.stream = async function* (signal) {
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      yield* [];
    };

    const code = await runEventsWait(makeDeps(out), {
      since: '10',
      timeout: '120',
      json: true,
    });

    expect(code).toBe(EXIT.ok);
    expect(JSON.parse(out.join('\n'))).toEqual({
      seq: 10,
      timedOut: true,
      events: [],
    });
  });

  it('aborts cleanly on SIGINT', async () => {
    let triggerSigint: (() => void) | undefined;
    state.stream = async function* (signal) {
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      yield* [];
    };

    const pending = runEventsWait(
      makeDeps([], {
        onSignal: (_signal, handler) => {
          triggerSigint = handler;
          return () => undefined;
        },
      }),
      { since: '10', timeout: '5000', json: true },
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    triggerSigint?.();

    const code = await pending;
    expect(code).toBe(130);
  });

  it.each([
    { since: '-1', json: true },
    { timeout: '99', json: true },
    { timeout: '60001', json: true },
    { max: '0', json: true },
  ])('rejects invalid options %j', async (options) => {
    await expect(runEventsWait(makeDeps(), options)).rejects.toThrow(CliError);
  });
});
