import { hostname } from 'node:os';

export const STATUS_LABEL_PREFIX = 'genba:';
export const HOST_LABEL_PREFIX = 'genba:host:';
export const PLAN_LABEL_PREFIX = 'genba:plan:';
export const LOCK_REF_PREFIX = 'refs/genba/locks/';
export const DEFAULT_HOST_SLUG = 'host';

export const QUEUED_LABEL: ClaimLabel = {
  name: 'genba:queued',
  color: 'FBCA04',
  description: 'Genba queued this order on a host',
};

export const RUNNING_LABEL: ClaimLabel = {
  name: 'genba:running',
  color: '0E8A16',
  description: 'Genba is actively working on this order',
};

export const DELIVERED_LABEL: ClaimLabel = {
  name: 'genba:delivered',
  color: '5319E7',
  description: 'Genba delivered a pull request for this order',
};

export const BLOCKED_LABEL: ClaimLabel = {
  name: 'genba:blocked',
  color: 'D93F0B',
  description: 'Genba is blocked and waiting for a human',
};

export const STATUS_LABELS: Record<IssueStatusPhase, ClaimLabel> = {
  queued: QUEUED_LABEL,
  running: RUNNING_LABEL,
  blocked: BLOCKED_LABEL,
  delivered: DELIVERED_LABEL,
};

export const ALL_STATUS_LABEL_NAMES: readonly string[] = [
  QUEUED_LABEL.name,
  RUNNING_LABEL.name,
  BLOCKED_LABEL.name,
  DELIVERED_LABEL.name,
];

export const ACTIVE_STATUS_LABEL_NAMES: readonly string[] = [
  QUEUED_LABEL.name,
  RUNNING_LABEL.name,
  BLOCKED_LABEL.name,
];

const HOST_LABEL_COLOR = '1D76DB';
const HOST_LABEL_DESCRIPTION = 'Genba host owning this order';
const PLAN_LABEL_COLOR = '0052CC';
const PLAN_LABEL_DESCRIPTION = 'Genba plan grouping for this order';
const HOST_SLUG_INVALID_RE = /[^a-z0-9-]+/g;
const EDGE_DASHES_RE = /^-+|-+$/g;

export type IssueStatusPhase = 'queued' | 'running' | 'blocked' | 'delivered';

export type ClaimLabel = {
  name: string;
  color: string;
  description: string;
};

export type LabelTransition = {
  add: ClaimLabel[];
  remove: string[];
};

export const normalizeHostSlug = (raw: string): string => {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replaceAll(HOST_SLUG_INVALID_RE, '-')
    .replaceAll(EDGE_DASHES_RE, '');
  return cleaned === '' ? DEFAULT_HOST_SLUG : cleaned;
};

export const resolveHostSlug = (
  configured?: string | null,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string => {
  const candidate = configured?.trim() || env['GC_HOST_NAME']?.trim();
  return normalizeHostSlug(candidate || hostname());
};

export const hostLabelOf = (host: string): ClaimLabel => ({
  name: `${HOST_LABEL_PREFIX}${normalizeHostSlug(host)}`,
  color: HOST_LABEL_COLOR,
  description: HOST_LABEL_DESCRIPTION,
});

export const planLabelOf = (planId: string): ClaimLabel => ({
  name: `${PLAN_LABEL_PREFIX}${planId.trim()}`,
  color: PLAN_LABEL_COLOR,
  description: PLAN_LABEL_DESCRIPTION,
});

export const orderLockRefOf = (issueNumber: number): string =>
  `${LOCK_REF_PREFIX}order-${issueNumber}`;

export const planLockRefOf = (planId: string): string =>
  `${LOCK_REF_PREFIX}plan-${planId.trim()}`;

export const hostFromLabels = (labels: readonly string[]): string | null => {
  const found = labels.find((label) => label.startsWith(HOST_LABEL_PREFIX));
  if (found === undefined) return null;
  const value = found.slice(HOST_LABEL_PREFIX.length).trim();
  return value === '' ? null : value;
};

export const planFromLabels = (labels: readonly string[]): string | null => {
  const found = labels.find((label) => label.startsWith(PLAN_LABEL_PREFIX));
  if (found === undefined) return null;
  const value = found.slice(PLAN_LABEL_PREFIX.length).trim();
  return value === '' ? null : value;
};

export const statusLabelFromLabels = (
  labels: readonly string[],
): IssueStatusPhase | null => {
  for (const phase of ['running', 'blocked', 'delivered', 'queued'] as const) {
    if (labels.includes(STATUS_LABELS[phase].name)) return phase;
  }
  return null;
};

export const statusTransitionOf = (
  phase: IssueStatusPhase,
  options?: { host?: string | null; planId?: string | null },
): LabelTransition => {
  const activeLabel = STATUS_LABELS[phase];
  const add: ClaimLabel[] = [activeLabel];
  if (options?.host) add.push(hostLabelOf(options.host));
  if (options?.planId) add.push(planLabelOf(options.planId));
  const remove = ALL_STATUS_LABEL_NAMES.filter(
    (name) => name !== activeLabel.name,
  );
  return { add, remove };
};

export const unlockRemovalsOf = (labels: readonly string[]): string[] => {
  const hostLabels = labels.filter((label) =>
    label.startsWith(HOST_LABEL_PREFIX),
  );
  return [...new Set([...ACTIVE_STATUS_LABEL_NAMES, ...hostLabels])];
};

export const shouldSkipIssueForHost = (
  labels: readonly string[],
  currentHost: string,
): boolean => {
  const normalizedHost = normalizeHostSlug(currentHost);
  const labelHost = hostFromLabels(labels);
  if (labelHost !== null && normalizeHostSlug(labelHost) !== normalizedHost) {
    return true;
  }
  return (
    labels.includes(RUNNING_LABEL.name) ||
    labels.includes(BLOCKED_LABEL.name) ||
    labels.includes(DELIVERED_LABEL.name)
  );
};
