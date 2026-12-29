import { describe, expect, expectTypeOf, it } from 'vitest';
import type { SseEventFrame } from '@repo/contracts/events.contract';
import { framesOf } from '../sse.ts';

const streamOf = (chunks: string[]): ReadableStream<Uint8Array> => {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
};

const collect = async (
  body: ReadableStream<Uint8Array>,
): Promise<SseEventFrame[]> => {
  const items: SseEventFrame[] = [];
  for await (const frame of framesOf(body)) items.push(frame);
  return items;
};

describe('framesOf', () => {
  it('parses single-line, multi-line data, CRLF, comments, and seq ids', async () => {
    const body = streamOf([
      ': connected\r\n\r\n',
      'id: 7\r\n',
      'data: {"type":"order",\r\n',
      'data: "at":"2026-12-29T10:00:00.000Z","factoryId":"f1","order":"a"}\r\n\r\n',
      ': beat\n\n',
      'id: 8\ndata: {"type":"cells","at":"2026-12-29T10:00:01.000Z"}\n\n',
    ]);

    const frames = await collect(body);

    expect(frames).toEqual([
      {
        seq: 7,
        data: {
          type: 'order',
          at: '2026-12-29T10:00:00.000Z',
          factoryId: 'f1',
          order: 'a',
        },
      },
      {
        seq: 8,
        data: {
          type: 'cells',
          at: '2026-12-29T10:00:01.000Z',
        },
      },
    ]);
    expectTypeOf(frames[0]!).toEqualTypeOf<SseEventFrame>();
  });

  it('omits seq when id is missing, non-numeric, or unsafe', async () => {
    const unsafe = String(Number.MAX_SAFE_INTEGER) + '9';
    const body = streamOf([
      'data: {"type":"order","at":"2026-12-29T10:00:00.000Z"}\n\n',
      'id: abc\ndata: {"type":"incident","at":"2026-12-29T10:00:01.000Z"}\n\n',
      `id: ${unsafe}\ndata: {"type":"agent","at":"2026-12-29T10:00:02.000Z"}\n\n`,
    ]);

    const frames = await collect(body);

    expect(frames).toHaveLength(3);
    for (const frame of frames) {
      expect(frame.seq).toBeUndefined();
    }
  });

  it('flushes trailing buffered frame without terminating blank line', async () => {
    const body = streamOf([
      'id: 12\n',
      'data: {"type":"job_started","at":"2026-12-29T10:00:00.000Z"}',
    ]);

    const frames = await collect(body);

    expect(frames).toEqual([
      {
        seq: 12,
        data: {
          type: 'job_started',
          at: '2026-12-29T10:00:00.000Z',
        },
      },
    ]);
  });

  it('rejects payloads that fail factoryEventSchema validation', async () => {
    const body = streamOf([
      'id: 1\ndata: {"type":"bogus","at":"2026-12-29T10:00:00.000Z"}\n\n',
    ]);

    await expect(collect(body)).rejects.toThrow();
  });
});
