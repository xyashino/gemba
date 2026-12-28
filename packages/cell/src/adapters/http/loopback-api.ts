import { z } from 'zod';
import { ApiError, ApiUnreachableError } from '#ports/loopback-api.port.ts';
import type {
  EventStreamOptions,
  LoopbackApiPort,
  SseFrame,
} from '#ports/loopback-api.port.ts';

const PREFIX = '/api/v1';
// Scaling down waits for Cells and their runners to stop.
const REQUEST_TIMEOUT_MS = 120_000;
const NON_NEGATIVE_INT = /^\d+$/;

const errorSchema = z.object({ type: z.string(), message: z.string() });

export type LoopbackApiOptions = {
  url: string;
  token: string;
  /** replaces the network, for a factory in this process */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
};

const fieldValueOf = (line: string, prefix: string): string => {
  const rest = line.slice(prefix.length);
  return rest.startsWith(' ') ? rest.slice(1) : rest;
};

const parseSeq = (raw: string): number | undefined => {
  if (!NON_NEGATIVE_INT.test(raw)) return undefined;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
};

async function* framesOf(
  body: ReadableStream<Uint8Array>,
): AsyncIterable<SseFrame> {
  const decoder = new TextDecoder();
  let buffered = '';
  let seq: number | undefined;
  let dataLines: string[] = [];

  const flush = (): SseFrame | null => {
    if (dataLines.length === 0) {
      seq = undefined;
      return null;
    }
    const frame: SseFrame = {
      ...(seq === undefined ? {} : { seq }),
      data: JSON.parse(dataLines.join('\n')) as unknown,
    };
    seq = undefined;
    dataLines = [];
    return frame;
  };

  for await (const chunk of body) {
    buffered += decoder.decode(chunk, { stream: true });
    const lines = buffered.split('\n');
    buffered = lines.pop() ?? '';
    for (const rawLine of lines) {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (line === '') {
        const frame = flush();
        if (frame !== null) yield frame;
      } else if (line.startsWith(':')) {
        continue;
      } else if (line.startsWith('id:')) {
        seq = parseSeq(fieldValueOf(line, 'id:').trim());
      } else if (line.startsWith('data:')) {
        dataLines.push(fieldValueOf(line, 'data:'));
      }
    }
  }
  buffered += decoder.decode();
  if (buffered.length > 0) {
    const line = buffered.endsWith('\r') ? buffered.slice(0, -1) : buffered;
    if (line.startsWith('id:')) {
      seq = parseSeq(fieldValueOf(line, 'id:').trim());
    } else if (line.startsWith('data:')) {
      dataLines.push(fieldValueOf(line, 'data:'));
    }
  }
  const trailing = flush();
  if (trailing !== null) yield trailing;
}

const eventsPathOf = (options?: EventStreamOptions): string =>
  options?.since === undefined
    ? '/events'
    : `/events?since=${encodeURIComponent(String(options.since))}`;

export const createLoopbackApi = ({
  url,
  token,
  fetch: transport = fetch,
}: LoopbackApiOptions): LoopbackApiPort => {
  const send = async (
    method: string,
    path: string,
    signal: AbortSignal,
    body?: unknown,
  ): Promise<Response> => {
    let response: Response;
    try {
      response = await transport(`${url}${PREFIX}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
    } catch {
      throw new ApiUnreachableError(`cannot reach the genba daemon at ${url}`);
    }
    if (response.ok) return response;
    const error = errorSchema.safeParse(
      await response.json().catch(() => null),
    );
    throw new ApiError(
      response.status,
      error.data?.type ?? 'unknown',
      error.data?.message ?? `daemon replied ${response.status}`,
    );
  };
  const eventStream = async function* (
    signal: AbortSignal,
    options?: EventStreamOptions,
  ): AsyncIterable<SseFrame> {
    const response = await send('GET', eventsPathOf(options), signal);
    if (response.body === null) return;
    try {
      for await (const frame of framesOf(response.body)) {
        yield frame;
      }
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  };
  return {
    request: async (method, path, body) =>
      (
        await send(method, path, AbortSignal.timeout(REQUEST_TIMEOUT_MS), body)
      ).json(),
    eventStream,
    events: async function* (signal) {
      for await (const frame of eventStream(signal)) {
        yield frame.data;
      }
    },
  };
};
