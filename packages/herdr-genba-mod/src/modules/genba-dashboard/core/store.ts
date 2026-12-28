import { emptyOrderDraft } from '../domain/format.ts';
import type { DashboardState } from '../domain/models.ts';

export type DashboardStore = {
  state: DashboardState;
};

export const createDashboardStore = (): DashboardStore => ({
  state: {
    tab: 'queue',
    filter: 'all',
    historyFilter: 'all',
    historyPage: 0,
    statsRange: 'all',
    page: 0,
    selectedSlug: null,
    selectedInboxPath: null,
    confirmKey: null,
    loading: false,
    busy: null,
    error: null,
    notice: null,
    queue: null,
    checksBySlug: {},
    orderDetails: {},
    loadingDetailSlug: null,
    inbox: null,
    incidents: [],
    stats: null,
    doctor: null,
    loadingDoctor: false,
    version: null,
    prPreview: null,
    newOrderOpen: false,
    newOrderField: 'title',
    newOrderError: null,
    newOrderDraft: emptyOrderDraft(''),
  },
});
