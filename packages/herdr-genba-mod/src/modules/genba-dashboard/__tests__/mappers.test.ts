import { describe, expect, it } from 'vitest';
import {
  errorOutputOf,
  parseActivityEvents,
  parseChecksMap,
  parseCreatedSlug,
  parseFirstRebaseEntry,
  parseIncidents,
  parsePrView,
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

  it('parses PR view, created slug, and first rebase entry safely', () => {
    expect(parsePrView(JSON.stringify({ checks: {} }))).toBeNull();
    expect(
      parsePrView(
        JSON.stringify({ pr: { number: 12, title: 'Fix', state: 'open' } }),
      )?.pr.number,
    ).toBe(12);
    expect(parseCreatedSlug(JSON.stringify({ slug: 'new-slug' }))).toBe(
      'new-slug',
    );
    expect(parseCreatedSlug('{}')).toBeNull();
    expect(
      parseFirstRebaseEntry(
        JSON.stringify({ entries: [{ status: 'failed', reason: 'conflict' }] }),
      ),
    ).toEqual({ status: 'failed', reason: 'conflict' });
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
});
