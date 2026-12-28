import { View, div, image } from 'gpui-kit';
import type { ElementBuilder, FocusHandle, ViewContext } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { checking, exec, props, shared, spaces, theme, window } from 'herdr';
import {
  SHARED_MACHINES_KEY,
  readSharedMachines,
} from '../../../shared/domain/genba-machine.ts';
import {
  createTargetExecutor,
  openExternalUrl,
} from '../../../shared/integration/herdr-exec.ts';
import {
  ACTIVITY_REFRESH_MS,
  DEFAULT_TIMEOUT_MS,
  FALLBACK_REFRESH_MS,
  REFRESH_MS,
  VISIBILITY_PAUSE_MS,
} from '../configuration/constraints.ts';
import { paletteOf } from '../configuration/palette.ts';
import { createDashboardFacade } from '../core/facade.ts';
import type { DashboardFacade } from '../core/facade.ts';
import { createDashboardStore } from '../core/store.ts';
import {
  canStartFactory,
  isConnectionBusySending,
} from '../domain/connection-fsm.ts';
import type { DashboardTarget, OrderItem } from '../domain/models.ts';
import { createArchivedOrderStorage } from '../integration/archived-storage.ts';
import { createGenbaClient } from '../integration/genba-client.ts';
import { createDashboardRepository } from '../integration/repository.ts';
import { renderActivity } from './activity-view.ts';
import { renderHeader, renderTargetPopover } from './header.ts';
import { renderHistory } from './history-view.ts';
import { renderIncidents } from './incidents-view.ts';
import { renderNewOrderModal } from './new-order-modal.ts';
import { renderPrPreview } from './pr-preview-modal.ts';
import { button, runAsync } from './primitives.ts';
import { renderQueue } from './queue-view.ts';
import { renderRail } from './rail.ts';
import { renderStats } from './stats-view.ts';
import { renderTabs } from './tabs.ts';

const resolveDefaultTarget = (): DashboardTarget => {
  const p = props() ?? {};
  const machine = typeof p.machine === 'string' && p.machine ? p.machine : null;
  let cwd = typeof p.cwd === 'string' && p.cwd ? p.cwd : null;
  if (!cwd) {
    const list = spaces().filter((s) => (s.machine ?? null) === machine);
    const genbaSpace = list.find((s) => (s.name ?? '').startsWith('genba:'));
    const fallback = genbaSpace ?? list[0];
    if (fallback?.folder) cwd = fallback.folder;
  }
  return { machine, cwd };
};

export default class GenbaDashboard extends View {
  private readonly facade: DashboardFacade;
  private modalFocus: FocusHandle | null = null;
  private previewFocus: FocusHandle | null = null;
  private lastRefreshAt = 0;
  private hiddenSinceAt: number | null = null;
  private loopGeneration: number | null = null;

  constructor() {
    super();
    const store = createDashboardStore();
    const resolveTarget = (): DashboardTarget =>
      store.state.selectedTarget ?? resolveDefaultTarget();
    const repo = createDashboardRepository(
      createTargetExecutor(resolveTarget, DEFAULT_TIMEOUT_MS),
      openExternalUrl,
    );
    const client = createGenbaClient({ execLocal: exec });
    this.facade = createDashboardFacade(
      store,
      repo,
      resolveTarget,
      {
        client,
        getMachines: () => readSharedMachines(shared(SHARED_MACHINES_KEY)),
      },
      createArchivedOrderStorage(checking),
    );
  }

  init(_props: unknown, cx: ViewContext): void {
    if (checking()) return;
    this.lastRefreshAt = Date.now();
    runAsync(cx, async (notify) => {
      await this.facade.connect(notify);
      this.ensureEventsLoop(cx);
    });
    cx.timer.every(REFRESH_MS, (timerCx) => {
      const visible = window()?.visible !== false;
      if (!visible) {
        if (this.hiddenSinceAt === null) {
          this.hiddenSinceAt = Date.now();
        } else if (
          !this.facade.isPaused &&
          Date.now() - this.hiddenSinceAt >= VISIBILITY_PAUSE_MS
        ) {
          runAsync(timerCx, (notify) => this.facade.pause(notify));
        }
        return;
      }
      this.hiddenSinceAt = null;
      if (this.facade.isPaused) {
        this.lastRefreshAt = Date.now();
        runAsync(timerCx, async (notify) => {
          await this.facade.resume(notify);
          this.ensureEventsLoop(timerCx);
        });
        return;
      }

      const { state } = this.facade;
      this.ensureEventsLoop(timerCx);
      if (this.facade.isLoading || state.busy || state.newOrderOpen) return;
      if (
        state.connection.state === 'machine_offline' ||
        state.connection.state === 'needs_login' ||
        state.connection.state === 'no_daemon'
      ) {
        return;
      }
      const intervalMs =
        this.facade.snapshotSupported === true
          ? FALLBACK_REFRESH_MS
          : REFRESH_MS;
      const dueByTimer = Date.now() - this.lastRefreshAt >= intervalMs;
      if (this.facade.pendingRefresh || dueByTimer) {
        this.lastRefreshAt = Date.now();
        const forceSnapshot = this.facade.pendingRefresh;
        runAsync(timerCx, (notify) =>
          this.facade.refresh(notify, { forceSnapshot }),
        );
      }
    });
    cx.timer.every(ACTIVITY_REFRESH_MS, (timerCx) => {
      if (this.facade.isPaused || window()?.visible === false) return;
      const { state } = this.facade;
      if (
        !this.facade.usesTunnel &&
        this.facade.snapshotSupported !== true &&
        state.tab === 'activity' &&
        !isConnectionBusySending(state.connection) &&
        !state.busy &&
        !state.newOrderOpen &&
        !state.prPreview
      ) {
        runAsync(timerCx, (notify) => this.facade.refreshActivity(notify));
      }
    });
  }

  private ensureEventsLoop(cx: ViewContext): void {
    const generation = this.facade.state.targetGeneration;
    if (this.loopGeneration === generation) return;
    if (this.facade.usesTunnel || this.facade.isPaused) return;
    if (this.facade.snapshotSupported === false) return;
    if (this.facade.state.lastEventSeq === null) return;
    this.loopGeneration = generation;
    runAsync(cx, async (notify) => {
      try {
        await this.facade.runEventsLoop(
          notify,
          () =>
            this.facade.isPaused ||
            this.facade.state.targetGeneration !== generation,
        );
      } finally {
        if (this.loopGeneration === generation) {
          this.loopGeneration = null;
        }
      }
    });
  }

  private openNewOrder(cx: ViewContext): void {
    this.facade.openNewOrder();
    if (!this.modalFocus && typeof cx.focus_handle === 'function') {
      this.modalFocus = cx.focus_handle();
    }
    this.modalFocus?.focus?.();
    cx.notify();
  }

  private openPrPreview(order: OrderItem, cx: ViewContext): void {
    if (!this.previewFocus && typeof cx.focus_handle === 'function') {
      this.previewFocus = cx.focus_handle();
    }
    this.previewFocus?.focus?.();
    runAsync(cx, (notify) => this.facade.openPrPreview(order, notify));
  }

  private renderConnectionBanner(): ElementBuilder | null {
    const p = paletteOf(theme());
    const { state } = this.facade;
    const conn = state.connection;

    if (conn.state === 'machine_offline') {
      return h_flex()
        .mx(20)
        .mt(12)
        .p(10)
        .gap(10)
        .items_center()
        .rounded(3)
        .border_1()
        .border_color(p.shuBorder)
        .bg(p.panel)
        .child(div().w(3).h(18).bg(p.shu))
        .child(
          div()
            .flex_1()
            .text_size(11.5)
            .text_color(p.shu)
            .child(`Machine offline: ${conn.reason}`),
        )
        .child(
          button('conn-retry', 'Retry', p, (_e, cx) =>
            runAsync(cx, async (notify) => {
              await this.facade.connect(notify);
              this.ensureEventsLoop(cx);
            }),
          ),
        );
    }

    if (conn.state === 'needs_login') {
      return h_flex()
        .mx(20)
        .mt(12)
        .p(10)
        .gap(10)
        .items_center()
        .rounded(3)
        .border_1()
        .border_color(p.shuBorder)
        .bg(p.panel)
        .child(div().w(3).h(18).bg(p.shu))
        .child(
          div()
            .flex_1()
            .text_size(11.5)
            .text_color(p.shu)
            .child(`Login required. Run: ${conn.command}`),
        )
        .child(
          button('conn-retry', 'Retry', p, (_e, cx) =>
            runAsync(cx, async (notify) => {
              await this.facade.connect(notify);
              this.ensureEventsLoop(cx);
            }),
          ),
        );
    }

    if (conn.state === 'no_daemon') {
      return h_flex()
        .mx(20)
        .mt(12)
        .p(10)
        .gap(10)
        .items_center()
        .rounded(3)
        .border_1()
        .border_color(p.borderStrong)
        .bg(p.panel)
        .child(div().w(3).h(18).bg(p.kin))
        .child(
          div()
            .flex_1()
            .text_size(11.5)
            .text_color(p.ink)
            .child('No Factory daemon is running for this repo.'),
        )
        .child(
          button(
            'err-start',
            'Start Factory',
            p,
            (_e, cx) =>
              runAsync(cx, (notify) =>
                this.facade.act('Start', ['start'], notify),
              ),
            { active: true, disabled: Boolean(state.busy) },
          ),
        )
        .child(
          button('conn-retry', 'Retry', p, (_e, cx) =>
            runAsync(cx, async (notify) => {
              await this.facade.connect(notify);
              this.ensureEventsLoop(cx);
            }),
          ),
        );
    }

    if (conn.state === 'reconnecting') {
      return h_flex()
        .mx(20)
        .mt(12)
        .p(10)
        .gap(10)
        .items_center()
        .rounded(3)
        .border_1()
        .border_color(p.borderStrong)
        .bg(p.panel)
        .child(div().w(3).h(18).bg(p.kin))
        .child(
          div()
            .flex_1()
            .text_size(11.5)
            .text_color(p.kin)
            .child(`Reconnecting (attempt ${conn.attempt}): ${conn.reason}`),
        );
    }

    if (!state.error && conn.state !== 'error') {
      return null;
    }

    const message = state.error ?? (conn.state === 'error' ? conn.message : '');

    return h_flex()
      .mx(20)
      .mt(12)
      .p(10)
      .gap(10)
      .items_center()
      .rounded(3)
      .border_1()
      .border_color(p.shuBorder)
      .bg(p.panel)
      .child(div().w(3).h(18).bg(p.shu))
      .child(div().flex_1().text_size(11.5).text_color(p.shu).child(message))
      .when(state.queue === null && canStartFactory(conn), (row) =>
        row.child(
          button(
            'err-start',
            'Start Factory',
            p,
            (_e, cx) =>
              runAsync(cx, (notify) =>
                this.facade.act('Start', ['start'], notify),
              ),
            { active: true, disabled: Boolean(state.busy) },
          ),
        ),
      )
      .child(
        button('err-retry', 'Retry', p, (_e, cx) =>
          runAsync(cx, async (notify) => {
            await this.facade.connect(notify);
            this.ensureEventsLoop(cx);
          }),
        ),
      );
  }

  render(): ElementBuilder {
    const p = paletteOf(theme());
    const { state } = this.facade;
    const banner = this.renderConnectionBanner();
    const activeView =
      state.tab === 'queue'
        ? renderQueue(this.facade, p, (order, cx) =>
            this.openPrPreview(order, cx),
          )
        : state.tab === 'history'
          ? renderHistory(this.facade, p, (order, cx) =>
              this.openPrPreview(order, cx),
            )
          : state.tab === 'activity'
            ? renderActivity(this.facade, p)
            : state.tab === 'incidents'
              ? renderIncidents(this.facade, p)
              : renderStats(this.facade, p);

    return div()
      .relative()
      .size_full()
      .bg(p.canvas)
      .text_color(p.ink)
      .overflow_hidden()
      .child(image(p.backdrop).absolute().top(0).left(0).size_full())
      .child(
        h_flex()
          .relative()
          .size_full()
          .child(renderRail(state, p))
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .h_full()
              .child(
                renderHeader(this.facade, p, (cx) => this.openNewOrder(cx)),
              )
              .child(renderTabs(this.facade, p))
              .when(Boolean(banner), (el) => el.child(banner))
              .child(activeView),
          ),
      )
      .when(state.targetPickerOpen, (el) =>
        el.child(renderTargetPopover(this.facade, p)),
      )
      .when(Boolean(state.prPreview), (el) =>
        el.child(renderPrPreview(this.facade, this.previewFocus, p)),
      )
      .when(state.newOrderOpen, (el) =>
        el.child(renderNewOrderModal(this.facade, this.modalFocus, p)),
      );
  }
}
