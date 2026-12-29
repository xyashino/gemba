export const REFRESH_MS = 10000;
export const FALLBACK_REFRESH_MS = 30000;
export const CHECKS_REFRESH_MS = 30000;
export const PR_SYNC_REFRESH_MS = 30000;
export const ACTIVITY_REFRESH_MS = 3000;
export const VISIBILITY_PAUSE_MS = 5000;
export const RECONNECT_BACKOFF_MS = 2000;
export const RECONNECT_MAX_ATTEMPTS = 5;
export const TUNNEL_POLL_MS = 3000;
export const TUNNEL_TIMEOUT_MS = 20000;
export const EVENTS_WAIT_TIMEOUT_MS = 25000;
export const EVENTS_WAIT_EXEC_BUFFER_MS = 5000;
export const EVENTS_WAIT_BACKOFF_MS = 5000;
export const EVENTS_WAIT_IDLE_MS = 1000;
export const ACTIVITY_LIMIT = 50;
export const DEFAULT_TIMEOUT_MS = 15000;
export const CHECKS_TIMEOUT_MS = 20000;
export const PR_SYNC_TIMEOUT_MS = 20000;
export const PULL_TIMEOUT_MS = 30000;
export const PR_ACTION_TIMEOUT_MS = 30000;
export const PR_REBASE_TIMEOUT_MS = 60000;
export const REBASE_TIMEOUT_MS = 300000;
export const PAGE_SIZE = 10;
export const MAX_DIFF_LINES = 500;
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ISSUE_REF_RE = /^#?(\d+)$/;
export const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;
export const SAFE_URL_RE = /^https?:\/\//i;

export const STATUS_FILTERS = [
  'all',
  'running',
  'blocked',
  'queued',
  'delivered',
  'merged',
] as const;

export const KANBAN_COLUMNS = [
  { id: 'queued', label: 'Queued' },
  { id: 'running', label: 'Running' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'delivered', label: 'Delivered' },
] as const;

export const HISTORY_FILTERS = [
  'all',
  'delivered',
  'merged',
  'closed',
  'cancelled',
] as const;

export const STATS_RANGES = [
  { id: 'all', label: 'All time' },
  { id: '24h', label: '24h' },
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
] as const;

export const ACTIVITY_FILTERS = ['all', 'cell', 'order'] as const;

export const TABS = [
  { id: 'queue', label: 'Queue' },
  { id: 'history', label: 'History' },
  { id: 'activity', label: 'Live' },
  { id: 'incidents', label: 'Incidents' },
  { id: 'stats', label: 'Stats' },
] as const;

export const INBOX_STATE_ORDER = [
  'ready',
  'updated',
  'invalid',
  'not_queued',
  'known',
] as const;

export const ORDER_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;

export const MODAL_FIELDS = ['title', 'slug', 'parent', 'body'] as const;

export const MERGE_METHODS = ['squash', 'rebase', 'merge'] as const;

export const STATUS_ORDER = [
  'running',
  'blocked',
  'queued',
  'delivered',
  'merged',
  'closed',
  'cancelled',
] as const;

export const SHIFT_CHAR_MAP: Record<string, string> = {
  '1': '!',
  '2': '@',
  '3': '#',
  '4': '$',
  '5': '%',
  '6': '^',
  '7': '&',
  '8': '*',
  '9': '(',
  '0': ')',
  '-': '_',
  '=': '+',
  '[': '{',
  ']': '}',
  '\\': '|',
  ';': ':',
  "'": '"',
  ',': '<',
  '.': '>',
  '/': '?',
  '`': '~',
};
