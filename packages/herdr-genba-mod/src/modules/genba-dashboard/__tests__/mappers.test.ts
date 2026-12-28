import { describe, expect, it } from 'vitest';
import {
  errorOutputOf,
  parseChecksMap,
  parseCreatedSlug,
  parseDoctorReport,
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

  it('parses doctor report checks with ok, warn, and fail counts', () => {
    const report = parseDoctorReport(
      JSON.stringify([
        { level: 'ok', name: 'config', detail: 'genba (configVersion 1)' },
        { level: 'warn', name: 'memory', detail: 'stale index' },
        { level: 'fail', name: 'github login', detail: 'not authenticated' },
      ]),
    );

    expect(report).toEqual({
      checks: [
        { level: 'ok', name: 'config', detail: 'genba (configVersion 1)' },
        { level: 'warn', name: 'memory', detail: 'stale index' },
        { level: 'fail', name: 'github login', detail: 'not authenticated' },
      ],
      okCount: 1,
      warnCount: 1,
      failCount: 1,
    });
  });

  it('rejects malformed doctor report payloads', () => {
    expect(parseDoctorReport('not-json')).toBeNull();
    expect(parseDoctorReport(JSON.stringify({ checks: [] }))).toBeNull();
    expect(
      parseDoctorReport(
        JSON.stringify([{ level: 'pass', name: 'config', detail: 'ok' }]),
      ),
    ).toBeNull();
    expect(
      parseDoctorReport(JSON.stringify([{ level: 'ok', name: 'config' }])),
    ).toBeNull();
  });
});
