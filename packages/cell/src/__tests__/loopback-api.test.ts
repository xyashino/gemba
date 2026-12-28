import { describe, expect, it } from 'vitest';
import { createLoopbackApi } from '#adapters/http/loopback-api.ts';
import type { SseFrame } from '#ports/loopback-api.port.ts';

const streamOf = (chunks: readonly string[]): ReadableStream<Uint8Array> => {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
};

describe('createLoopbackApi SSE streaming', () => {
  it('passes since query param and parses id and data frames across chunks', async () => {
    const requestedUrls: string[] = [];
    const api = createLoopbackApi({
      url: 'http://127.0.0.1:7072',
      token: 'secret',
      fetch: async (url) => {
        requestedUrls.push(url);
        return new Response(
          streamOf([
            ': connected\n\n',
            'id: 4\r\nevent: order\r\n',
            'data: {"type":"order","order":"alpha"}\r\n\r\n',
            ': beat\n\n',
            'id: 5\ndata: {"type":"job_finished",',
            '"order":"alpha"}\n\n',
          ]),
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        );
      },
    });

    const frames: SseFrame[] = [];
    for await (const frame of api.eventStream(new AbortController().signal, {
      since: 3,
    })) {
      frames.push(frame);
    }

    expect(requestedUrls).toEqual([
      'http://127.0.0.1:7072/api/v1/events?since=3',
    ]);
    expect(frames).toEqual([
      { seq: 4, data: { type: 'order', order: 'alpha' } },
      { seq: 5, data: { type: 'job_finished', order: 'alpha' } },
    ]);
  });

  it('keeps events(signal) yielding only parsed data without since param', async () => {
    const requestedUrls: string[] = [];
    const api = createLoopbackApi({
      url: 'http://127.0.0.1:7072',
      token: 'secret',
      fetch: async (url) => {
        requestedUrls.push(url);
        return new Response(
          streamOf(['id: 9\ndata: {"type":"order","order":"beta"}\n\n']),
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        );
      },
    });

    const items: unknown[] = [];
    for await (const item of api.events(new AbortController().signal)) {
      items.push(item);
    }

    expect(requestedUrls).toEqual(['http://127.0.0.1:7072/api/v1/events']);
    expect(items).toEqual([{ type: 'order', order: 'beta' }]);
  });

  it('omits seq when SSE id is missing or non-numeric', async () => {
    const api = createLoopbackApi({
      url: 'http://127.0.0.1:7072',
      token: 'secret',
      fetch: async () =>
        new Response(
          streamOf([
            'data: {"n":1}\n\n',
            'id: abc\ndata: {"n":2}\n\n',
            'id: 7\ndata: {"n":3}\n\n',
          ]),
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        ),
    });

    const frames: SseFrame[] = [];
    for await (const frame of api.eventStream(new AbortController().signal)) {
      frames.push(frame);
    }

    expect(frames).toEqual([
      { data: { n: 1 } },
      { data: { n: 2 } },
      { seq: 7, data: { n: 3 } },
    ]);
  });
});
