import { describe, expect, it } from 'vitest';
import { createCellFactoryClient } from '../cell-client.ts';

type RecordedCall = {
  url: string;
  init: RequestInit;
};

const jsonResponse = (body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

const SAMPLE_JOB = {
  id: 'job-1',
  orderId: 'ord-1',
  stepId: 'step-1',
  cellId: 'cell_1',
  stationId: 'build',
  attempt: 1,
  status: 'completed' as const,
  runner: null,
  model: null,
  tier: null,
  durationMs: 50,
  session: null,
  costUsd: null,
  usage: null,
  startedAt: '2026-12-29T10:00:00.000Z',
  finishedAt: '2026-12-29T10:00:01.000Z',
};

describe('createCellFactoryClient', () => {
  it('calls claim, trackRunner, recordEvent, and completeJob endpoints', async () => {
    const calls: RecordedCall[] = [];
    const client = createCellFactoryClient({
      url: 'http://127.0.0.1:9999',
      token: 'tok-cell',
      fetch: async (url, init) => {
        calls.push({ url, init });
        if (url.endsWith('/cells/claims')) {
          return jsonResponse({ code: 200, assignment: null });
        }
        if (url.endsWith('/jobs/job-1/complete')) {
          return jsonResponse({ code: 200, job: SAMPLE_JOB });
        }
        return jsonResponse({ code: 200 });
      },
    });

    const claimed = await client.claim({ cellId: 'cell_1' });
    const tracked = await client.trackRunner({
      runner: { pid: 123, command: 'claude' },
    });
    const recorded = await client.recordEvent({
      orderId: 'ord-1',
      stationId: 'build',
      kind: 'turn',
      turn: 1,
    });
    const completed = await client.completeJob('job-1', {
      cellId: 'cell_1',
      durationMs: 50,
      outcome: { kind: 'passed' },
    });

    expect(claimed.assignment).toBeNull();
    expect(tracked.code).toBe(200);
    expect(recorded.code).toBe(200);
    expect(completed.job.id).toBe('job-1');
    expect(calls.map((c) => c.url)).toEqual([
      'http://127.0.0.1:9999/api/v1/cells/claims',
      'http://127.0.0.1:9999/api/v1/cells/runner',
      'http://127.0.0.1:9999/api/v1/cells/events',
      'http://127.0.0.1:9999/api/v1/jobs/job-1/complete',
    ]);
  });
});
