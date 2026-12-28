import { View, div, image } from 'gpui-kit';
import type { ElementBuilder, FocusHandle, ViewContext } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { checking, props, spaces, theme } from 'herdr';
import {
  createTargetExecutor,
  openExternalUrl,
} from '../../../shared/integration/herdr-exec.ts';
import {
  ACTIVITY_REFRESH_MS,
  DEFAULT_TIMEOUT_MS,
  REFRESH_MS,
} from '../configuration/constraints.ts';
import { paletteOf } from '../configuration/palette.ts';
import { createDashboardFacade } from '../core/facade.ts';
import type { DashboardFacade } from '../core/facade.ts';
import { createDashboardStore } from '../core/store.ts';
import type { DashboardTarget, OrderItem } from '../domain/models.ts';
import { createDashboardRepository } from '../integration/repository.ts';
import { renderActivity } from './activity-view.ts';
import { renderHeader, renderTargetPopover } from './header.ts';
import { renderHistory } from './history-view.ts';
import { renderInbox } from './inbox-view.ts';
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

  constructor() {
    super();
    const store = createDashboardStore();
    const resolveTarget = (): DashboardTarget =>
      store.state.selectedTarget ?? resolveDefaultTarget();
    const repo = createDashboardRepository(
      createTargetExecutor(resolveTarget, DEFAULT_TIMEOUT_MS),
      openExternalUrl,
    );
    this.facade = createDashboardFacade(store, repo, resolveTarget);
  }

  init(_props: unknown, cx: ViewContext): void {
    if (checking()) return;
    runAsync(cx, (notify) => this.facade.refresh(notify));
    cx.timer.every(REFRESH_MS, (timerCx) => {
      const { state } = this.facade;
      if (!state.loading && !state.busy && !state.newOrderOpen) {
        runAsync(timerCx, (notify) => this.facade.refresh(notify));
      }
    });
    cx.timer.every(ACTIVITY_REFRESH_MS, (timerCx) => {
      const { state } = this.facade;
      if (
        state.tab === 'activity' &&
        !state.activityLoading &&
        !state.busy &&
        !state.newOrderOpen &&
        !state.prPreview
      ) {
        runAsync(timerCx, (notify) => this.facade.refreshActivity(notify));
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

  render(): ElementBuilder {
    const p = paletteOf(theme());
    const { state } = this.facade;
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
            : state.tab === 'inbox'
              ? renderInbox(this.facade, p)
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
              .when(Boolean(state.error), (el) =>
                el.child(
                  h_flex()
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
                        .child(state.error),
                    )
                    .when(state.queue === null, (row) =>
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
                        runAsync(cx, (notify) => this.facade.refresh(notify)),
                      ),
                    ),
                ),
              )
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
