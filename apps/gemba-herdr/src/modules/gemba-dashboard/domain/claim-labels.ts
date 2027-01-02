export const LOCK_REF_PREFIX = 'refs/genba/locks/';
export const HOST_LABEL_PREFIX = 'genba:host:';
export const PLAN_LABEL_PREFIX = 'genba:plan:';
export const QUEUED_LABEL = 'genba:queued';
export const ACTIVE_STATUS_REMOVALS = [
  'genba:running',
  'genba:blocked',
  'genba:delivered',
] as const;

export const normalizeLockRef = (refName: string): string =>
  refName.startsWith(LOCK_REF_PREFIX)
    ? refName
    : `${LOCK_REF_PREFIX}${refName}`;
