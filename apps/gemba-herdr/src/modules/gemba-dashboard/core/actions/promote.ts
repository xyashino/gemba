import type {
  InboxIssue,
  MachineId,
  MachinePickerState,
  OrderPriority,
} from '../../domain/models.ts';
import { normalizeHost } from '../../domain/plans.ts';
import { machineEligibilityOf } from '../../domain/remote-url.ts';
import type { GembaClient } from '../../integration/gemba-client.ts';
import type { DashboardRepository } from '../../integration/repository.ts';
import type { DashboardStore } from '../store.ts';

const VALID_PRIORITIES = new Set<string>(['low', 'medium', 'high', 'critical']);
const ACTIVE_STATUS_REMOVALS = [
  'genba:running',
  'genba:blocked',
  'genba:delivered',
] as const;
const LOCK_REF_PREFIX = 'refs/genba/locks/';
const HOST_LABEL_PREFIX = 'genba:host:';
const PLAN_LABEL_PREFIX = 'genba:plan:';

const normalizePriority = (raw: string | null | undefined): OrderPriority =>
  raw && VALID_PRIORITIES.has(raw) ? (raw as OrderPriority) : 'medium';

const hostLabelOf = (host: string): string =>
  `${HOST_LABEL_PREFIX}${normalizeHost(host) ?? host}`;

const lockRefsForRequest = (
  request: MachinePickerState['request'],
): string[] =>
  request.kind === 'plan'
    ? [`${LOCK_REF_PREFIX}plan-${request.planId.trim()}`]
    : [`${LOCK_REF_PREFIX}order-${request.issue.issueNumber}`];

const issuesForRequest = (
  request: MachinePickerState['request'],
): readonly InboxIssue[] =>
  request.kind === 'plan' ? request.issues : [request.issue];

const orderPayloadForIssue = (
  issue: InboxIssue,
  defaultLine: string,
  planIdOverride: string | null,
) => ({
  slug: issue.slug || String(issue.issueNumber),
  title:
    (issue.title ?? '').trim() || issue.slug || `Issue #${issue.issueNumber}`,
  body: issue.body ?? '',
  line: (issue.line ?? '').trim() || defaultLine,
  type: null,
  priority: normalizePriority(issue.priority),
  parentSlug: issue.parentSlug ?? null,
  planId: planIdOverride ?? issue.planId ?? null,
  issueNumber: issue.issueNumber,
  issueUrl: issue.issueUrl ?? null,
});

const isSameRequest = (
  a: MachinePickerState['request'],
  b: MachinePickerState['request'],
): boolean => {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'plan' && b.kind === 'plan') return a.planId === b.planId;
  if (a.kind === 'issue' && b.kind === 'issue') {
    return a.issue.issueNumber === b.issue.issueNumber;
  }
  return false;
};

const labelsForIssue = (
  targetHost: string,
  planId: string | null,
): string[] => {
  const add = ['genba:queued', hostLabelOf(targetHost)];
  if (planId) add.push(`${PLAN_LABEL_PREFIX}${planId.trim()}`);
  return add;
};

export const openMachinePicker = async (
  store: DashboardStore,
  repo: DashboardRepository,
  request: MachinePickerState['request'],
  notify: () => void,
): Promise<void> => {
  store.state.error = null;
  store.state.machinePicker = {
    request,
    localRemoteUrl: null,
    localRepoAvailable: true,
    loading: true,
  };
  notify();
  const remoteUrl = repo.getLocalRemoteUrl
    ? await repo.getLocalRemoteUrl().catch(() => null)
    : null;
  if (!store.state.machinePicker) return;
  store.state.machinePicker = {
    request,
    localRemoteUrl: remoteUrl,
    localRepoAvailable: remoteUrl !== null,
    loading: false,
  };
  notify();
};

export const closeMachinePicker = (store: DashboardStore): void => {
  store.state.machinePicker = null;
};

export const promoteToMachine = async (
  store: DashboardStore,
  repo: DashboardRepository,
  client: GembaClient | undefined,
  refreshMachine: (
    machineId: MachineId,
    notify: () => void,
    opts?: { forceSnapshot?: boolean },
  ) => Promise<void>,
  request: MachinePickerState['request'],
  targetMachineId: MachineId,
  notify: () => void,
  localRemoteUrlOverride?: string | null,
): Promise<void> => {
  if (store.state.busy) return;
  const session = store.state.machines[targetMachineId];
  if (!session) {
    store.state.error = `Machine not found: ${targetMachineId}`;
    notify();
    return;
  }
  if (!client) {
    store.state.error = 'Factory client unavailable';
    notify();
    return;
  }
  if (!repo.acquireRemoteLock || !repo.setIssueLabels) {
    store.state.error = 'Local git/forge helpers unavailable';
    notify();
    return;
  }

  const previousError = store.state.promotionError;
  const retrying =
    previousError !== null &&
    previousError.machineId === targetMachineId &&
    isSameRequest(previousError.request, request);

  store.state.busy = `Queue on ${session.label}`;
  store.state.error = null;
  store.state.notice = null;
  store.state.noticeUrl = null;
  store.state.promotionError = null;
  notify();

  const acquiredLocks: string[] = retrying ? [...previousError.lockRefs] : [];
  let appliedRemoteUrl: string | null = retrying
    ? (previousError.remoteUrl ?? null)
    : null;
  const targetHost = normalizeHost(session.host) ?? session.id;
  try {
    const localRemoteUrl =
      localRemoteUrlOverride !== undefined
        ? localRemoteUrlOverride
        : repo.getLocalRemoteUrl
          ? await repo.getLocalRemoteUrl().catch(() => null)
          : null;
    appliedRemoteUrl = localRemoteUrl;
    const localRepoAvailable = localRemoteUrl !== null;
    const eligibility = machineEligibilityOf(
      session,
      localRemoteUrl,
      localRepoAvailable,
    );
    if (!eligibility.eligible || !eligibility.projectId) {
      throw new Error(
        `Cannot queue on ${session.label}: ${eligibility.reason ?? 'ineligible'}`,
      );
    }

    if (!retrying) {
      const lockRefs = lockRefsForRequest(request);
      for (const refName of lockRefs) {
        const outcome = await repo.acquireRemoteLock(refName);
        if (outcome === 'already_locked') {
          throw new Error(`Already claimed on remote (${refName}).`);
        }
        acquiredLocks.push(refName);
      }
    }

    const issues = issuesForRequest(request);
    const planIdOverride = request.kind === 'plan' ? request.planId : null;
    const labelWarnings: string[] = [];
    for (const issue of issues) {
      const warnings = await repo.setIssueLabels({
        issueNumber: issue.issueNumber,
        add: labelsForIssue(targetHost, planIdOverride ?? issue.planId ?? null),
        remove: [...ACTIVE_STATUS_REMOVALS],
        remoteUrl: localRemoteUrl,
      });
      labelWarnings.push(...warnings);
    }

    const defaultLine = store.state.inbox?.lines?.[0] ?? 'standard';
    const payload = {
      projectId: eligibility.projectId,
      orders: issues.map((issue) =>
        orderPayloadForIssue(issue, defaultLine, planIdOverride),
      ),
    };
    const res = await client.send(
      '/api/v1/orders/import',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      },
      targetMachineId,
    );
    if (!res.ok) {
      throw new Error(res.reason);
    }

    store.state.machinePicker = null;
    if (
      request.kind === 'issue' &&
      store.state.selectedInboxIssue === request.issue.issueNumber
    ) {
      store.state.selectedInboxIssue = null;
    }
    const baseNotice =
      request.kind === 'plan'
        ? `Queued plan ${request.planId} on ${session.label} (${targetHost})`
        : `Queued #${request.issue.issueNumber} on ${session.label} (${targetHost})`;
    store.state.notice =
      labelWarnings.length > 0
        ? `${baseNotice} (label warning: ${labelWarnings[0]})`
        : baseNotice;
    store.state.busy = null;
    await refreshMachine(targetMachineId, notify, { forceSnapshot: true });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    if (acquiredLocks.length > 0) {
      const message = `Lock acquired for ${targetHost}, but import failed on ${session.label}: ${reason}. Retry or unlock.`;
      store.state.error = message;
      store.state.promotionError = {
        message,
        machineId: targetMachineId,
        host: targetHost,
        lockRefs: acquiredLocks,
        request,
        remoteUrl: appliedRemoteUrl,
      };
    } else {
      store.state.error = reason;
    }
    store.state.busy = null;
    notify();
  }
};

export const unlockFailedPromotion = async (
  store: DashboardStore,
  repo: DashboardRepository,
  notify: () => void,
): Promise<void> => {
  const pending = store.state.promotionError;
  if (!pending || store.state.busy) return;
  if (!repo.releaseRemoteLock) {
    store.state.error = 'Local git unlock helper unavailable';
    notify();
    return;
  }
  store.state.busy = 'Unlocking';
  notify();
  try {
    for (const refName of pending.lockRefs) {
      await repo.releaseRemoteLock(refName);
    }
    if (repo.setIssueLabels) {
      const removeLabels = ['genba:queued', hostLabelOf(pending.host)];
      for (const issue of issuesForRequest(pending.request)) {
        await repo
          .setIssueLabels({
            issueNumber: issue.issueNumber,
            add: [],
            remove: removeLabels,
            remoteUrl: pending.remoteUrl ?? null,
          })
          .catch(() => []);
      }
    }
    store.state.promotionError = null;
    store.state.error = null;
    store.state.notice = `Unlocked ${pending.lockRefs.join(', ')}`;
  } catch (err) {
    store.state.error = err instanceof Error ? err.message : String(err);
  } finally {
    store.state.busy = null;
    notify();
  }
};
