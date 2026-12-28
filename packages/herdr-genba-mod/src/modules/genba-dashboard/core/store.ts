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
    selectedInboxPath: null,
    confirmKey: null,
    connection: INITIAL_CONNECTION,
    busy: null,
    error: null,
    notice: null,
    queue: null,
    checksBySlug: {},
    orderDetails: {},
    loadingDetailSlug: null,
    archivedSlugs: [],
    inbox: null,
    incidents: [],
    stats: null,
    activity: [],
    activityFilter: 'all',
    version: null,
    lastEventSeq: null,
    targetGeneration: 0,
    lastChecksAt: null,
    prPreview: null,
    newOrderOpen: false,
    newOrderField: 'title',
    newOrderError: null,
    newOrderDraft: emptyOrderDraft(''),
  },
});
