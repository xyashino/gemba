import {
  IMAGE_EXT_RE,
  INBOX_STATE_ORDER,
  ISSUE_REF_RE,
  SAFE_URL_RE,
  SHIFT_CHAR_MAP,
  SLUG_RE,
} from '../configuration/constraints.ts';
import type {
  CreatedOrderResult,
  InboxIssue,
  KeyInput,
  OrderDraft,
} from './models.ts';

export type ValidatedOrderDraft =
  | {
      ok: true;
      title: string;
      rawSlug: string;
      slug: string;
      line: string;
      priority: string;
      parent: string;
      body: string;
    }
  | { ok: false; error: string };

const parseJsonSafe = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export const formatDuration = (ms: number | undefined): string => {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0s';
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
};

export const formatNumber = (value: number | undefined): string => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
};

export const formatCost = (value: number | undefined): string => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '$0.00';
  return `$${value.toFixed(value < 1 ? 4 : 2)}`;
};

export const summarizeRebase = (stdout: string): string => {
  const report = parseJsonSafe(stdout) as {
    entries?: Array<{ status?: string }>;
  } | null;
  const entries = Array.isArray(report?.entries) ? report.entries : null;
  if (!entries) return 'Rebase ok';
  const rebased = entries.filter(
    (e) => e.status === 'rebased-clean' || e.status === 'rebased-agent',
  ).length;
  const failed = entries.filter((e) => e.status === 'failed').length;
  const skipped = entries.filter((e) => e.status === 'skipped').length;
  return `Rebase: ${rebased} rebased, ${skipped} skipped${failed ? `, ${failed} failed` : ''}`;
};

export const formatIssueRef = (
  issueNumber: number | null | undefined,
): string | null =>
  typeof issueNumber === 'number' &&
  Number.isSafeInteger(issueNumber) &&
  issueNumber > 0
    ? `#${issueNumber}`
    : null;

export const formatCreatedOrderNotice = (
  created: CreatedOrderResult,
): string =>
  created.issueNumber !== null
    ? `Created #${created.issueNumber} (${created.slug})`
    : `Created ${created.slug}`;

export const formatCloseIssueNotice = (stdout: string): string => {
  const report = parseJsonSafe(stdout) as {
    issueNumber?: number;
    alreadyClosed?: boolean;
  } | null;
  if (!report || typeof report !== 'object') return 'Close issue ok';
  const issueRef = formatIssueRef(report.issueNumber);
  if (report.alreadyClosed) {
    return issueRef ? `Already closed ${issueRef}` : 'Issue already closed';
  }
  return issueRef ? `Closed ${issueRef}` : 'Close issue ok';
};

export const formatOrderUnlockNotice = (stdout: string): string => {
  const report = parseJsonSafe(stdout) as {
    issueNumber?: number;
    removedLabels?: string[];
  } | null;
  if (!report || typeof report !== 'object') return 'Order unlocked';
  const issueRef = formatIssueRef(report.issueNumber);
  const removed = Array.isArray(report.removedLabels)
    ? report.removedLabels.length
    : 0;
  const prefix = issueRef ? `Unlocked ${issueRef}` : 'Order unlocked';
  return removed > 0 ? `${prefix} (removed ${removed} label(s))` : prefix;
};

export const summarizeImport = (stdout: string): string => {
  const report = parseJsonSafe(stdout) as {
    imported?: number;
    updated?: number;
    cancelled?: number;
    skipped?: number;
  } | null;
  if (!report || typeof report !== 'object') return 'Import ok';
  const imported = typeof report.imported === 'number' ? report.imported : 0;
  const updated = typeof report.updated === 'number' ? report.updated : 0;
  const cancelled = typeof report.cancelled === 'number' ? report.cancelled : 0;
  const parts = [`imported ${imported}`];
  if (updated > 0) parts.push(`updated ${updated}`);
  if (cancelled > 0) parts.push(`cancelled ${cancelled}`);
  return parts.join(', ');
};

export const isImportableInboxIssue = (issue: InboxIssue): boolean =>
  issue.state === 'ready' || issue.state === 'updated';

export const sortInboxIssues = (
  issues: readonly InboxIssue[] | undefined,
): InboxIssue[] =>
  (issues ?? []).slice().sort((a, b) => {
    const rankA = INBOX_STATE_ORDER.indexOf(
      a.state as (typeof INBOX_STATE_ORDER)[number],
    );
    const rankB = INBOX_STATE_ORDER.indexOf(
      b.state as (typeof INBOX_STATE_ORDER)[number],
    );
    const orderA = rankA === -1 ? INBOX_STATE_ORDER.length : rankA;
    const orderB = rankB === -1 ? INBOX_STATE_ORDER.length : rankB;
    if (orderA !== orderB) return orderA - orderB;
    const nameA = a.slug || String(a.issueNumber);
    const nameB = b.slug || String(b.issueNumber);
    return nameA.localeCompare(nameB);
  });

export const slugifyTitle = (title: string): string =>
  title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '');

export const emptyOrderDraft = (line: string): OrderDraft => ({
  title: '',
  slug: '',
  line,
  priority: 'medium',
  parent: '',
  body: '',
});

export const validateOrderDraft = (
  draft: OrderDraft,
  availableLines: readonly string[],
): ValidatedOrderDraft => {
  const title = draft.title.trim();
  const rawSlug = draft.slug.trim();
  const slug = rawSlug || slugifyTitle(title);
  const line = draft.line || availableLines[0] || '';
  const priority = draft.priority || 'medium';
  const rawParent = draft.parent.trim();
  if (!title) return { ok: false, error: 'Title is required.' };
  if (!SLUG_RE.test(slug)) {
    return {
      ok: false,
      error: 'Slug must be lowercase kebab-case (letters, digits, hyphens).',
    };
  }
  if (!line) {
    return { ok: false, error: 'Select a line (none available from inbox).' };
  }
  let parent = '';
  if (rawParent) {
    const issueMatch = ISSUE_REF_RE.exec(rawParent);
    if (issueMatch) {
      const parsed = Number(issueMatch[1]);
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        return {
          ok: false,
          error: 'Depends on must be a #<number> or lowercase kebab-case slug.',
        };
      }
      parent = `#${parsed}`;
    } else if (SLUG_RE.test(rawParent)) {
      parent = rawParent;
    } else {
      return {
        ok: false,
        error: 'Depends on must be a #<number> or lowercase kebab-case slug.',
      };
    }
  }
  return {
    ok: true,
    title,
    rawSlug,
    slug,
    line,
    priority,
    parent,
    body: draft.body,
  };
};

export const keyTextOf = (e: KeyInput): string | null => {
  if (typeof e.key_char === 'string' && e.key_char.length > 0) {
    return e.key_char;
  }
  const key = e.key;
  if (key === 'space') return ' ';
  if (typeof key !== 'string' || key.length !== 1) return null;
  if (e.modifiers?.shift) return SHIFT_CHAR_MAP[key] ?? key.toUpperCase();
  return key;
};

export const isSafeHttpUrl = (url: string | null | undefined): url is string =>
  typeof url === 'string' && SAFE_URL_RE.test(url);

export const isImageFile = (file: string): boolean => IMAGE_EXT_RE.test(file);

export const evidencePathOf = (
  cwd: string,
  slug: string,
  file: string,
): string =>
  `${cwd.replace(/\/+$/, '')}/.evidences/${slug}/${file.replace(/^\/+/, '')}`;
