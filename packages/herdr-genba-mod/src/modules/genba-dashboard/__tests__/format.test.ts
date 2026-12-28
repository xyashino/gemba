import { describe, expect, it } from 'vitest';
import {
  emptyOrderDraft,
  evidencePathOf,
  formatCost,
  formatDuration,
  formatNumber,
  isImageFile,
  isSafeHttpUrl,
  keyTextOf,
  slugifyTitle,
  sortInboxFiles,
  summarizeRebase,
  validateOrderDraft,
} from '../domain/format.ts';

describe('dashboard formatters and validation', () => {
  it('formats durations across seconds, minutes, and hours', () => {
    expect(formatDuration(undefined)).toBe('0s');
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(45_000)).toBe('45s');
    expect(formatDuration(125_000)).toBe('2m 5s');
    expect(formatDuration(3_720_000)).toBe('1h 2m');
  });

  it('formats numbers and costs concisely', () => {
    expect(formatNumber(undefined)).toBe('0');
    expect(formatNumber(420)).toBe('420');
    expect(formatNumber(2_500)).toBe('2.5k');
    expect(formatNumber(1_400_000)).toBe('1.4M');
    expect(formatCost(undefined)).toBe('$0.00');
    expect(formatCost(0.0234)).toBe('$0.0234');
    expect(formatCost(4.5)).toBe('$4.50');
  });

  it('summarizes rebase JSON reports and handles non-JSON fallback', () => {
    const json = JSON.stringify({
      entries: [
        { status: 'rebased-clean' },
        { status: 'rebased-agent' },
        { status: 'skipped' },
        { status: 'failed' },
      ],
    });
    expect(summarizeRebase(json)).toBe(
      'Rebase: 2 rebased, 1 skipped, 1 failed',
    );
    expect(summarizeRebase('not json')).toBe('Rebase ok');
  });

  it('sorts inbox files by state priority then slug', () => {
    const sorted = sortInboxFiles([
      { path: 'c.md', slug: 'z-known', state: 'known' },
      { path: 'b.md', slug: 'b-ready', state: 'ready' },
      { path: 'a.md', slug: 'a-ready', state: 'ready' },
      { path: 'd.md', slug: 'bad', state: 'invalid' },
    ]);
    expect(sorted.map((f) => f.slug)).toEqual([
      'a-ready',
      'b-ready',
      'bad',
      'z-known',
    ]);
  });

  it('validates order drafts and derives slugs from titles', () => {
    expect(slugifyTitle('Fix Windows Dashboard!')).toBe(
      'fix-windows-dashboard',
    );
    expect(validateOrderDraft(emptyOrderDraft('fast'), ['fast'])).toEqual({
      ok: false,
      error: 'Title is required.',
    });
    expect(
      validateOrderDraft(
        { ...emptyOrderDraft('fast'), title: 'Add feature', slug: 'BAD_SLUG' },
        ['fast'],
      ),
    ).toEqual({
      ok: false,
      error: 'Slug must be lowercase kebab-case (letters, digits, hyphens).',
    });
    expect(
      validateOrderDraft({ ...emptyOrderDraft(''), title: 'Add feature' }, []),
    ).toEqual({
      ok: false,
      error: 'Select a line (none available from inbox).',
    });
    expect(
      validateOrderDraft({ ...emptyOrderDraft(''), title: 'Add Feature' }, [
        'standard',
      ]),
    ).toEqual({
      ok: true,
      title: 'Add Feature',
      rawSlug: '',
      slug: 'add-feature',
      line: 'standard',
      priority: 'medium',
      parent: '',
      body: '',
    });
  });

  it('maps keyboard input, safe URLs, and evidence image paths', () => {
    expect(keyTextOf({ key: 'space' })).toBe(' ');
    expect(keyTextOf({ key: '1', modifiers: { shift: true } })).toBe('!');
    expect(keyTextOf({ key: 'a', key_char: 'ą' })).toBe('ą');
    expect(keyTextOf({ key: 'enter' })).toBeNull();
    expect(isSafeHttpUrl('https://github.com/xyashino/genba/pull/1')).toBe(
      true,
    );
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isImageFile('shot.PNG')).toBe(true);
    expect(isImageFile('trace.log')).toBe(false);
    expect(evidencePathOf('/repo/', 'my-slug', '/screen.png')).toBe(
      '/repo/.evidences/my-slug/screen.png',
    );
  });
});
