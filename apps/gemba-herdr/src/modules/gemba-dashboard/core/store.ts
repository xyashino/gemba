import { INITIAL_CONNECTION } from '../domain/connection-fsm.ts';
import { emptyOrderDraft } from '../domain/format.ts';
import type { DashboardState } from '../domain/models.ts';

export type DashboardStore = {
  state: DashboardState;
};

export const createDashboardStore = (): DashboardStore => ({
  state: {
    selectedTarget: null,
    targetPickerOpen: false,
    tab: 'queue',
    filter: 'all',
    historyFilter: 'all',
    historyPage: 0,
    statsRange: 'all',
    page: 0,
    selectedSlug: null,
    selectedInboxIssue: null,
    confirmKey: null,
    connection: INITIAL_CONNECTION,
    busy: null,
    error: null,
    notice: null,
    noticeUrl: null,
    queue: null,
    checksBySlug: {},
    orderDetails: {},
    loadingDetailSlug: null,
    inbox: null,
    openPrs: [],
    incidents: [],
    stats: null,
    activity: [],
    activityFilter: 'all',
    version: null,
    currentHost: null,
    collapsedPlans: {},
    lastEventSeq: null,
    targetGeneration: 0,
    lastChecksAt: null,
    lastInboxAt: null,
    lastOpenPrsAt: null,
    lastSyncAt: null,
    prPreview: null,
    newOrderOpen: false,
    newOrderField: 'title',
    newOrderError: null,
    newOrderDraft: emptyOrderDraft(''),
  },
});
