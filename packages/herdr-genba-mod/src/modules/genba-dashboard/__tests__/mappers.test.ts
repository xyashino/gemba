import { describe, expect, it } from 'vitest';
import {
  errorOutputOf,
  parseChecksMap,
  parseCreatedSlug,
  parseFirstRebaseEntry,
  parseIncidents,
  parsePrView,
  parseUpdateCheck,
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

  it('parses update check payload only when a newer release is available', () => {
    expect(
      parseUpdateCheck(
        JSON.stringify({
          current: '0.1.1',
          latest: 'v0.2.0',
          updateAvailable: true,
          url: 'https://github.com/xyashino/genba/releases/tag/v0.2.0',
        }),
      ),
    ).toEqual({
      current: '0.1.1',
      latest: 'v0.2.0',
      url: 'https://github.com/xyashino/genba/releases/tag/v0.2.0',
    });
    expect(
      parseUpdateCheck(
        JSON.stringify({
          current: '0.2.0',
          latest: 'v0.2.0',
          updateAvailable: false,
        }),
      ),
    ).toBeNull();
    expect(parseUpdateCheck('not-json')).toBeNull();
    expect(
      parseUpdateCheck(JSON.stringify({ updateAvailable: true, latest: '' })),
    ).toBeNull();
  });
});
