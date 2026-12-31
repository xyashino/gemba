import { describe, expect, it } from 'vitest';
import { applyLiveEvents, toActivityEvent } from '../domain/events.ts';

describe('dashboard live events', () => {
  it('maps FactoryEvent SSE payloads into activity entries', () => {
    expect(
      toActivityEvent({
        type: 'job_started',
        at: '2026-12-31T10:00:00.000Z',
        order: 'fix-live-tab',
        station: 'build',
        status: 'running',
        detail: 'attempt 2 on cell_1',
      }),
    ).toEqual({
      timestamp: '2026-12-31T10:00:00.000Z',
      kind: 'job_started',
      orderSlug: 'fix-live-tab',
      cellId: 'cell_1',
      stationId: 'build',
      summary: 'attempt 2 on cell_1',
    });

    expect(
      toActivityEvent({
        type: 'order',
        at: '2026-12-31T10:01:00.000Z',
        order: 'fix-live-tab',
        status: 'delivered',
      }),
    ).toEqual({
      timestamp: '2026-12-31T10:01:00.000Z',
      kind: 'order',
      orderSlug: 'fix-live-tab',
      cellId: 'factory',
      summary: 'delivered',
    });
  });

  it('keeps legacy activity payloads working and ignores invalid shapes', () => {
    expect(
      toActivityEvent({
        timestamp: '2026-12-31T10:02:00.000Z',
        kind: 'order_created',
        cellId: 'cell_3',
        orderSlug: 'legacy-order',
        stationId: 'plan',
        summary: 'created order',
      }),
    ).toEqual({
      timestamp: '2026-12-31T10:02:00.000Z',
      kind: 'order_created',
      cellId: 'cell_3',
      orderSlug: 'legacy-order',
      stationId: 'plan',
      summary: 'created order',
    });

    expect(toActivityEvent(null)).toBeNull();
    expect(toActivityEvent([])).toBeNull();
    expect(toActivityEvent({ at: '2026-12-31T10:02:00.000Z' })).toBeNull();
  });

  it('prepends newest live events and avoids reloading queue for pure agent events', () => {
    const initial = [
      {
        timestamp: '2026-12-31T09:59:00.000Z',
        kind: 'order',
        cellId: 'factory',
        summary: 'queued',
      },
    ];

    const agentEffect = applyLiveEvents(initial, { 'ord-1': { steps: [] } }, [
      {
        type: 'agent',
        at: '2026-12-31T10:00:00.000Z',
        order: 'ord-1',
        station: 'build',
        status: 'turn',
      },
    ]);

    expect(agentEffect.shouldReloadQueue).toBe(false);
    expect(agentEffect.shouldReloadInboxAndStats).toBe(false);
    expect(agentEffect.invalidatedSlug).toBe('ord-1');
    expect(agentEffect.orderDetails).toEqual({});
    expect(agentEffect.activity).toHaveLength(2);
    expect(agentEffect.activity[0]).toEqual({
      timestamp: '2026-12-31T10:00:00.000Z',
      kind: 'agent',
      orderSlug: 'ord-1',
      cellId: 'factory',
      stationId: 'build',
      summary: 'turn',
    });

    const jobEffect = applyLiveEvents(agentEffect.activity, {}, [
      {
        type: 'job_finished',
        at: '2026-12-31T10:01:00.000Z',
        order: 'ord-1',
        station: 'build',
        status: 'passed',
      },
    ]);

    expect(jobEffect.shouldReloadQueue).toBe(true);
    expect(jobEffect.shouldReloadInboxAndStats).toBe(true);
    expect(jobEffect.activity[0]?.kind).toBe('job_finished');
  });
});
