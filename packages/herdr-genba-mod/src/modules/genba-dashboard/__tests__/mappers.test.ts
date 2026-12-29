import { describe, expect, it } from 'vitest';
import {
  errorOutputOf,
  isSnapshotUnsupported,
  parseActivityEvents,
  parseChecksMap,
  parseCreatedOrder,
  parseEventsWait,
  parseFirstRebaseEntry,
  parseInbox,
  parseIncidents,
  parsePrView,
  parseSnapshot,
} from '../integration/mappers.ts';

describe('dashboard integration mappers', () => {
  it('prefers stderr and stdout over fallback message', () => {
    expect(errorOutputOf('out', 'err ', 'fallback')).toBe('err out');
    expect(errorOutputOf('  ', '', 'fallback')).toBe('fallback');
  });

  it('maps checks array by order slug and ignores malformed payloads', () => {
    const map = parseChecksMap(
      JSON.stringify([
        { slug: 'order-a', state: 'passing' },
        { slug: 'order-b', state: 'failing' },
      ]),
    );
    expect(map).toEqual({
      'order-a': { slug: 'order-a', state: 'passing' },
      'order-b': { slug: 'order-b', state: 'failing' },
    });
    expect(parseChecksMap('invalid')).toBeNull();
  });

  it('returns empty incidents list on invalid JSON', () => {
    expect(parseIncidents('not-json')).toEqual([]);
    expect(parseIncidents(JSON.stringify([{ id: 'inc-1' }]))).toEqual([
      { id: 'inc-1' },
    ]);
  });

  it('parses PR view, created order, and first rebase entry safely', () => {
    expect(parsePrView(JSON.stringify({ checks: {} }))).toBeNull();
    expect(
      parsePrView(
        JSON.stringify({ pr: { number: 12, title: 'Fix', state: 'open' } }),
      )?.pr.number,
    ).toBe(12);
    expect(
      parseCreatedOrder(
        JSON.stringify({
          issueNumber: 55,
          issueUrl: 'https://github.com/xyashino/genba/issues/55',
          slug: 'new-slug',
        }),
      ),
    ).toEqual({
      issueNumber: 55,
      issueUrl: 'https://github.com/xyashino/genba/issues/55',
      slug: 'new-slug',
    });
    expect(parseCreatedOrder(JSON.stringify({ slug: 'new-slug' }))).toEqual({
      issueNumber: null,
      issueUrl: null,
      slug: 'new-slug',
    });
    expect(parseCreatedOrder('{}')).toBeNull();
    expect(
      parseFirstRebaseEntry(
        JSON.stringify({ entries: [{ status: 'failed', reason: 'conflict' }] }),
      ),
    ).toEqual({ status: 'failed', reason: 'conflict' });
  });

  it('parses issue-backed inbox items across states and drops malformed entries', () => {
    expect(parseInbox('not-json')).toBeNull();
    expect(
      parseInbox(
        JSON.stringify({
          daemonRunning: true,
          label: 'genba:order',
          lines: ['standard', 'fast'],
          issues: [
            {
              issueNumber: 10,
              issueUrl: 'https://github.com/xyashino/genba/issues/10',
              slug: 'ready-order',
              state: 'ready',
              title: 'Ready order',
              line: 'standard',
              priority: 'high',
            },
            {
              issueNumber: 11,
              issueUrl: 'https://github.com/xyashino/genba/issues/11',
              slug: 'updated-order',
              state: 'updated',
              title: 'Edited order',
              line: 'fast',
            },
            {
              issueNumber: 12,
              issueUrl: 'https://github.com/xyashino/genba/issues/12',
              slug: 'known-order',
              state: 'known',
            },
            {
              issueNumber: 13,
              issueUrl: 'https://github.com/xyashino/genba/issues/13',
              slug: '13',
              state: 'invalid',
              error: 'bad frontmatter',
            },
            { issueNumber: 0, state: 'ready' },
            { slug: 'missing-number', state: 'ready' },
          ],
        }),
      ),
    ).toEqual({
      daemonRunning: true,
      label: 'genba:order',
      lines: ['standard', 'fast'],
      issues: [
        {
          issueNumber: 10,
          issueUrl: 'https://github.com/xyashino/genba/issues/10',
          slug: 'ready-order',
          state: 'ready',
          title: 'Ready order',
          line: 'standard',
          priority: 'high',
        },
        {
          issueNumber: 11,
          issueUrl: 'https://github.com/xyashino/genba/issues/11',
          slug: 'updated-order',
          state: 'updated',
          title: 'Edited order',
          line: 'fast',
        },
        {
          issueNumber: 12,
          issueUrl: 'https://github.com/xyashino/genba/issues/12',
          slug: 'known-order',
          state: 'known',
        },
        {
          issueNumber: 13,
          issueUrl: 'https://github.com/xyashino/genba/issues/13',
          slug: '13',
          state: 'invalid',
          error: 'bad frontmatter',
        },
      ],
    });
  });

  it('parses valid activity events and drops malformed entries', () => {
    expect(parseActivityEvents('not-json')).toEqual([]);
    expect(
      parseActivityEvents(
        JSON.stringify([
          {
            timestamp: '2026-12-28T10:00:00.000Z',
            kind: 'station_passed',
            orderSlug: 'add-live',
            cellId: 'cell_1',
            stationId: 'build',
            summary: 'build passed',
          },
          { timestamp: '2026-12-28T10:01:00.000Z', kind: 'cell_idle' },
          {
            timestamp: '2026-12-28T10:02:00.000Z',
            kind: 'cell_started',
            cellId: 'cell_2',
          },
        ]),
      ),
    ).toEqual([
      {
        timestamp: '2026-12-28T10:00:00.000Z',
        kind: 'station_passed',
        orderSlug: 'add-live',
        cellId: 'cell_1',
        stationId: 'build',
        summary: 'build passed',
      },
      {
        timestamp: '2026-12-28T10:02:00.000Z',
        kind: 'cell_started',
        cellId: 'cell_2',
        summary: 'cell_started',
      },
    ]);
  });

  it('parses unchanged and full snapshot payloads and rejects invalid JSON', () => {
    expect(parseSnapshot('not-json')).toBeNull();
    expect(parseSnapshot(JSON.stringify({ queue: {} }))).toBeNull();
    expect(parseSnapshot(JSON.stringify({ unchanged: true, seq: 7 }))).toEqual({
      unchanged: true,
      seq: 7,
    });
    expect(
      parseSnapshot(
        JSON.stringify({
          version: '0.2.0 (abc)\n',
          seq: 12,
          queue: { desired: 2, cells: [], orders: [] },
          inbox: { lines: ['standard'], issues: [] },
          incidents: [{ id: 'inc-1' }],
          stats: { totals: { orders: 3 } },
          activity: [
            {
              timestamp: '2026-12-28T10:00:00.000Z',
              kind: 'order_created',
              cellId: 'cell_1',
              summary: 'created',
            },
            { bad: true },
          ],
        }),
      ),
    ).toEqual({
      unchanged: false,
      version: '0.2.0 (abc)',
      seq: 12,
      queue: { desired: 2, cells: [], orders: [] },
      inbox: { lines: ['standard'], issues: [] },
      incidents: [{ id: 'inc-1' }],
      stats: { totals: { orders: 3 } },
      activity: [
        {
          timestamp: '2026-12-28T10:00:00.000Z',
          kind: 'order_created',
          cellId: 'cell_1',
          summary: 'created',
        },
      ],
    });
  });

  it('parses events wait responses and drops malformed event entries', () => {
    expect(parseEventsWait('invalid')).toBeNull();
    expect(parseEventsWait(JSON.stringify({ seq: 5 }))).toBeNull();
    expect(
      parseEventsWait(JSON.stringify({ seq: 5, timedOut: true, events: [] })),
    ).toEqual({ seq: 5, timedOut: true, events: [] });
    expect(
      parseEventsWait(
        JSON.stringify({
          seq: 9,
          timedOut: false,
          events: [
            { seq: 8, event: { kind: 'a' } },
            { seq: 'bad', event: {} },
            { seq: 9, event: { kind: 'b' } },
          ],
        }),
      ),
    ).toEqual({
      seq: 9,
      timedOut: false,
      events: [
        { seq: 8, event: { kind: 'a' } },
        { seq: 9, event: { kind: 'b' } },
      ],
    });
  });

  it('detects unsupported snapshot command outputs', () => {
    expect(isSnapshotUnsupported(0, '', 'Usage: genba')).toBe(false);
    expect(isSnapshotUnsupported(2, '', 'Usage: genba <command>')).toBe(true);
    expect(isSnapshotUnsupported(1, '', 'Unknown command: snapshot')).toBe(
      true,
    );
    expect(isSnapshotUnsupported(3, '', 'daemon unreachable')).toBe(false);
  });
});
