import { emptyOrderDraft } from '../domain/format.ts';
import type { DashboardState } from '../domain/models.ts';

export type DashboardStore = {
  state: DashboardState;
  lastUpdateCheckAt: number | null;
};

export const createDashboardStore = (): DashboardStore => ({
  lastUpdateCheckAt: null,
  state: {
    tab: 'queue',
    filter: 'all',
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
    version: null,
    updateInfo: null,
    prPreview: null,
    newOrderOpen: false,
    newOrderField: 'title',
    newOrderError: null,
    newOrderDraft: emptyOrderDraft(''),
  },
});
