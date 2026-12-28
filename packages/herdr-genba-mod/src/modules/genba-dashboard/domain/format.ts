import {
  IMAGE_EXT_RE,
  INBOX_STATE_ORDER,
  SAFE_URL_RE,
  SHIFT_CHAR_MAP,
  SLUG_RE,
} from '../configuration/constraints.ts';
import type { InboxFile, KeyInput, OrderDraft } from './models.ts';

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

export const sortInboxFiles = (
  files: readonly InboxFile[] | undefined,
): InboxFile[] =>
  (files ?? []).slice().sort((a, b) => {
    const rankA = INBOX_STATE_ORDER.indexOf(
      a.state as (typeof INBOX_STATE_ORDER)[number],
    );
    const rankB = INBOX_STATE_ORDER.indexOf(
      b.state as (typeof INBOX_STATE_ORDER)[number],
    );
    const orderA = rankA === -1 ? INBOX_STATE_ORDER.length : rankA;
    const orderB = rankB === -1 ? INBOX_STATE_ORDER.length : rankB;
    if (orderA !== orderB) return orderA - orderB;
    const nameA = a.slug ?? a.path ?? '';
    const nameB = b.slug ?? b.path ?? '';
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
  return {
    ok: true,
    title,
    rawSlug,
    slug,
    line,
    priority,
    parent: draft.parent,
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
