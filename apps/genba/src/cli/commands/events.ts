import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError, onSignalOf } from '../context.ts';
import { requireDaemon } from '../daemon-link.ts';

const NON_NEGATIVE_INT_RE = /^\d+$/;
const DEFAULT_TIMEOUT_MS = 25_000;
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_EVENTS = 50;
const COALESCE_MS = 50;
const INTERRUPTED_EXIT = 130;

export type EventsWaitOptions = {
  since?: string;
  timeout?: string;
  max?: string;
  json: boolean;
};

export type WaitedEvent = {
  seq: number;
  event: unknown;
};

export type EventsWaitResult = {
  seq: number;
  timedOut: boolean;
  events: WaitedEvent[];
};

const parseNonNegativeInt = (flag: string, raw: string): number => {
  const parsed = Number(raw);
  if (!NON_NEGATIVE_INT_RE.test(raw) || !Number.isSafeInteger(parsed)) {
    throw new CliError(
      `invalid ${flag} value "${raw}": expected a non-negative integer`,
    );
  }
  return parsed;
};

const parseTimeoutMs = (raw: string | undefined): number => {
  if (raw === undefined) return DEFAULT_TIMEOUT_MS;
  const parsed = parseNonNegativeInt('--timeout', raw);
  if (parsed < MIN_TIMEOUT_MS || parsed > MAX_TIMEOUT_MS) {
    throw new CliError(
      `invalid --timeout value "${raw}": expected an integer between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`,
    );
  }
  return parsed;
};

const parseMaxEvents = (raw: string | undefined): number => {
  if (raw === undefined) return DEFAULT_MAX_EVENTS;
  const parsed = parseNonNegativeInt('--max', raw);
  if (parsed < 1) {
    throw new CliError(
      `invalid --max value "${raw}": expected a positive integer`,
    );
  }
  return parsed;
};

export const runEventsWait = async (
  deps: CliDeps,
  options: EventsWaitOptions,
): Promise<number> => {
  const requestedSince =
    options.since === undefined
      ? undefined
      : parseNonNegativeInt('--since', options.since);
  const timeoutMs = parseTimeoutMs(options.timeout);
  const maxEvents = parseMaxEvents(options.max);
  const { api, health } = await requireDaemon(deps);
  const since = requestedSince ?? health.eventSeq;

  const stop = new AbortController();
  let interrupted = false;
  let timedOut = false;
  let coalesceTimer: ReturnType<typeof setTimeout> | undefined;
  const off = onSignalOf(deps, 'SIGINT', () => {
    interrupted = true;
    stop.abort();
  });
  const timeoutTimer = setTimeout(() => {
    timedOut = true;
    stop.abort();
  }, timeoutMs);

  const collected: WaitedEvent[] = [];
  let lastSeq = since;

  try {
    for await (const frame of api.events.stream(stop.signal, { since })) {
      if (frame.seq === undefined || frame.seq <= since) continue;
      if (collected.length === 0) {
        clearTimeout(timeoutTimer);
        coalesceTimer = setTimeout(() => stop.abort(), COALESCE_MS);
      }
      collected.push({ seq: frame.seq, event: frame.data });
      if (frame.seq > lastSeq) lastSeq = frame.seq;
      if (collected.length >= maxEvents) {
        stop.abort();
        break;
      }
    }
  } catch (error) {
    if (!stop.signal.aborted) throw error;
  } finally {
    clearTimeout(timeoutTimer);
    if (coalesceTimer !== undefined) clearTimeout(coalesceTimer);
    off();
  }

  if (interrupted) return INTERRUPTED_EXIT;

  const result: EventsWaitResult = {
    seq: lastSeq,
    timedOut: collected.length === 0 && timedOut,
    events: collected,
  };

  deps.out(
    options.json
      ? JSON.stringify(result)
      : result.timedOut
        ? `timed out at seq ${result.seq}`
        : `${result.events.length} event(s), seq ${result.seq}`,
  );
  return EXIT.ok;
};
