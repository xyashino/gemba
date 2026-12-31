import { describe, expect, it } from 'vitest';
import {
  emptyOrderDraft,
  evidencePathOf,
  formatCloseIssueNotice,
  formatCost,
  formatCreatedOrderNotice,
  formatDuration,
  formatIssueRef,
  formatNumber,
  isImageFile,
  isImportableInboxIssue,
  isSafeHttpUrl,
  keyTextOf,
  slugifyTitle,
  sortInboxIssues,
  summarizeImport,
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

  it('sorts inbox issues by state priority including updated then slug', () => {
    const sorted = sortInboxIssues([
      { issueNumber: 4, issueUrl: null, slug: 'z-known', state: 'known' },
      { issueNumber: 2, issueUrl: null, slug: 'b-ready', state: 'ready' },
      { issueNumber: 1, issueUrl: null, slug: 'a-ready', state: 'ready' },
      { issueNumber: 5, issueUrl: null, slug: 'edited', state: 'updated' },
      { issueNumber: 3, issueUrl: null, slug: 'bad', state: 'invalid' },
    ]);
    expect(sorted.map((i) => i.slug)).toEqual([
      'a-ready',
      'b-ready',
      'edited',
      'bad',
      'z-known',
    ]);
    expect(isImportableInboxIssue(sorted[0]!)).toBe(true);
    expect(isImportableInboxIssue(sorted[2]!)).toBe(true);
    expect(isImportableInboxIssue(sorted[3]!)).toBe(false);
    expect(isImportableInboxIssue(sorted[4]!)).toBe(false);
  });

  it('formats issue references, created order notices, and import summaries', () => {
    expect(formatIssueRef(42)).toBe('#42');
    expect(formatIssueRef(null)).toBeNull();
    expect(formatIssueRef(0)).toBeNull();
    expect(
      formatCreatedOrderNotice({
        issueNumber: 55,
        issueUrl: 'https://github.com/xyashino/gemba/issues/55',
        slug: 'my-order',
      }),
    ).toBe('Created #55 (my-order)');
    expect(
      formatCreatedOrderNotice({
        issueNumber: null,
        issueUrl: null,
        slug: 'my-order',
      }),
    ).toBe('Created my-order');
    expect(
      summarizeImport(
        JSON.stringify({ imported: 2, updated: 1, cancelled: 0 }),
      ),
    ).toBe('imported 2, updated 1');
    expect(summarizeImport('bad')).toBe('Import ok');
    expect(
      formatCloseIssueNotice(JSON.stringify({ issueNumber: 42, closed: true })),
    ).toBe('Closed #42');
    expect(
      formatCloseIssueNotice(
        JSON.stringify({ issueNumber: 42, closed: true, alreadyClosed: true }),
      ),
    ).toBe('Already closed #42');
    expect(formatCloseIssueNotice('bad')).toBe('Close issue ok');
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
    expect(
      validateOrderDraft(
        { ...emptyOrderDraft('standard'), title: 'Child', parent: '42' },
        ['standard'],
      ),
    ).toEqual({
      ok: true,
      title: 'Child',
      rawSlug: '',
      slug: 'child',
      line: 'standard',
      priority: 'medium',
      parent: '#42',
      body: '',
    });
    expect(
      validateOrderDraft(
        {
          ...emptyOrderDraft('standard'),
          title: 'Child',
          parent: 'parent-slug',
        },
        ['standard'],
      ),
    ).toEqual({
      ok: true,
      title: 'Child',
      rawSlug: '',
      slug: 'child',
      line: 'standard',
      priority: 'medium',
      parent: 'parent-slug',
      body: '',
    });
    expect(
      validateOrderDraft(
        { ...emptyOrderDraft('standard'), title: 'Child', parent: 'BAD REF!' },
        ['standard'],
      ),
    ).toEqual({
      ok: false,
      error: 'Depends on must be a #<number> or lowercase kebab-case slug.',
    });
  });

  it('maps keyboard input, safe URLs, and evidence image paths', () => {
    expect(keyTextOf({ key: 'space' })).toBe(' ');
    expect(keyTextOf({ key: '1', modifiers: { shift: true } })).toBe('!');
    expect(keyTextOf({ key: 'a', key_char: 'ą' })).toBe('ą');
    expect(keyTextOf({ key: 'enter' })).toBeNull();
    expect(isSafeHttpUrl('https://github.com/xyashino/gemba/pull/1')).toBe(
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
