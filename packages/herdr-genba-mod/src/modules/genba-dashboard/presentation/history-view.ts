import { div } from 'gpui-kit';
import type { ElementBuilder, ViewContext } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { HISTORY_FILTERS, PAGE_SIZE } from '../configuration/constraints.ts';
import type { Palette } from '../configuration/palette.ts';
import { statusTone } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import {
  filterHistoryOrders,
  partitionOrdersForBoard,
} from '../domain/board.ts';
import { formatIssueRef, isSafeHttpUrl } from '../domain/format.ts';
import type { OrderItem } from '../domain/models.ts';
import { button, runAsync } from './primitives.ts';

const renderHistoryRow = (
  facade: DashboardFacade,
  order: OrderItem,
  p: Palette,
  onOpenPrPreview: (order: OrderItem, cx: ViewContext) => void,
): ElementBuilder => {
  const { state } = facade;
  const selected = state.selectedSlug === order.slug;
  const tone = statusTone(p, order.status);
  const check = state.checksBySlug[order.slug] ?? null;
  const checkTone = check ? statusTone(p, check.state) : null;
  const detail = selected ? (state.orderDetails[order.slug] ?? null) : null;
  const steps = Array.isArray(detail?.steps) ? detail.steps : [];
  const waitingOn = detail?.waitingOn ?? order.waitingOn ?? null;
  const canPreview = Boolean(order.prNumber);
  const issueRef = formatIssueRef(order.issueNumber);
  const issueUrl = isSafeHttpUrl(order.issueUrl) ? order.issueUrl : null;

  return v_flex()
    .w_full()
    .flex_none()
    .rounded(4)
    .border_1()
    .border_color(selected ? p.kin : p.border)
    .bg(selected ? p.panelSelected : p.panel)
    .overflow_hidden()
    .child(
      h_flex()
        .id(`history-order-${order.slug}`)
        .w_full()
        .items_center()
        .cursor_pointer()
        .hover((s) => s.bg(p.panelHover))
        .on_click((_e, cx) =>
          runAsync(cx, (notify) => facade.toggleOrder(order.slug, notify)),
        )
        .child(div().w(3).h(38).flex_none().bg(tone.fg))
        .child(
          h_flex()
            .flex_1()
            .min_w(0)
            .px(12)
            .py(9)
            .gap(10)
            .items_center()
            .child(
              div()
                .w(104)
                .flex_none()
                .px(6)
                .py(2)
                .rounded(2)
                .bg(tone.bg)
                .text_size(10.5)
                .text_color(tone.fg)
                .child(order.status),
            )
            .child(
              div()
                .w(210)
                .flex_none()
                .truncate()
                .text_size(12)
                .font_medium()
                .text_color(p.ink)
                .child(order.slug),
            )
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(12)
                .text_color(p.muted)
                .child(order.title ?? ''),
            )
            .when(Boolean(check && checkTone), (el) =>
              el.child(
                div()
                  .px(6)
                  .py(1)
                  .rounded(2)
                  .bg(checkTone!.bg)
                  .text_size(10)
                  .text_color(checkTone!.fg)
                  .child(`CI: ${check!.state}`),
              ),
            )
            .child(
              div()
                .px(6)
                .py(1)
                .rounded(2)
                .border_1()
                .border_color(p.border)
                .bg(p.inset)
                .text_size(10)
                .text_color(p.dim)
                .child(order.line ?? ''),
            )
            .when(Boolean(issueRef), (el) =>
              el.child(
                div()
                  .id(`history-issue-${order.slug}`)
                  .text_size(11)
                  .font_medium()
                  .text_color(issueUrl ? p.muted : p.dim)
                  .when(Boolean(issueUrl), (node) =>
                    node
                      .cursor_pointer()
                      .hover((s) => s.text_color(p.ink))
                      .on_click((e, cx) => {
                        e?.stop_propagation?.();
                        cx.stop_propagation();
                        facade.openUrl(issueUrl!);
                      }),
                  )
                  .child(issueUrl ? `${issueRef} ↗` : issueRef),
              ),
            )
            .when(Boolean(order.prNumber), (el) =>
              el.child(
                div()
                  .text_size(11)
                  .font_medium()
                  .text_color(p.kin)
                  .child(`PR #${order.prNumber}`),
              ),
            ),
        ),
    )
    .when(selected, (el) =>
      el.child(
        v_flex()
          .px(16)
          .pb(14)
          .pt(10)
          .gap(10)
          .border_t(1)
          .border_color(p.border)
          .child(
            h_flex()
              .gap(10)
              .items_center()
              .flex_wrap()
              .child(
                div()
                  .text_size(11)
                  .text_color(p.dim)
                  .child(`Priority: ${order.priority ?? 'medium'}`),
              )
              .when(Boolean(waitingOn), (row) =>
                row.child(
                  div()
                    .px(6)
                    .py(1)
                    .rounded(2)
                    .bg(p.kinSoft)
                    .text_size(10.5)
                    .text_color(p.kin)
                    .child(
                      `waiting on ${waitingOn!.slug} (${waitingOn!.status})`,
                    ),
                ),
              )
              .when(Boolean(issueRef), (row) =>
                row.child(
                  div()
                    .id(`history-issue-url-${order.slug}`)
                    .text_size(11)
                    .text_color(issueUrl ? p.kin : p.muted)
                    .when(Boolean(issueUrl), (node) =>
                      node
                        .cursor_pointer()
                        .hover((s) => s.text_color(p.ink))
                        .on_click(() => facade.openUrl(issueUrl!)),
                    )
                    .child(
                      issueUrl ? `Issue ${issueRef} ↗` : `Issue ${issueRef}`,
                    ),
                ),
              )
              .when(Boolean(order.prUrl), (row) =>
                row.child(
                  div()
                    .id(`history-pr-url-${order.slug}`)
                    .text_size(11)
                    .text_color(p.kin)
                    .cursor_pointer()
                    .hover((s) => s.text_color(p.ink))
                    .on_click(() => facade.openUrl(order.prUrl!))
                    .child(order.prUrl),
                ),
              )
              .child(div().flex_1())
              .when(canPreview, (row) =>
                row.child(
                  button(
                    `history-preview-pr-${order.slug}`,
                    'Preview PR',
                    p,
                    (_e, cx) => onOpenPrPreview(order, cx),
                  ),
                ),
              ),
          )
          .when(
            steps.length > 0 || state.loadingDetailSlug === order.slug,
            (box) =>
              box.child(
                h_flex()
                  .gap(6)
                  .flex_wrap()
                  .items_center()
                  .when(
                    steps.length === 0 &&
                      state.loadingDetailSlug === order.slug,
                    (row) =>
                      row.child(
                        div()
                          .text_size(10.5)
                          .text_color(p.dim)
                          .child('Loading steps...'),
                      ),
                  )
                  .children(
                    steps.map((step) => {
                      const sTone = statusTone(p, step.status);
                      return h_flex()
                        .px(7)
                        .py(2)
                        .gap(5)
                        .items_center()
                        .rounded(2)
                        .border_1()
                        .border_color(p.border)
                        .bg(p.inset)
                        .text_size(10.5)
                        .child(div().size(6).rounded(3).bg(sTone.fg))
                        .child(
                          div()
                            .text_color(p.ink)
                            .child(step.stationId ?? 'step'),
                        )
                        .child(
                          div()
                            .text_color(p.dim)
                            .child(
                              `${step.status} (${step.attemptsUsed ?? 0}/${step.maxAttempts ?? 0})`,
                            ),
                        );
                    }),
                  ),
              ),
          )
          .child(
            div()
              .max_h(220)
              .overflow_y_scroll()
              .p(12)
              .rounded(3)
              .border_1()
              .border_color(p.border)
              .bg(p.inset)
              .text_size(11.5)
              .text_color(p.muted)
              .child((order.body ?? '').slice(0, 1800) || '(no body)'),
          ),
      ),
    );
};

export const renderHistory = (
  facade: DashboardFacade,
  p: Palette,
  onOpenPrPreview: (order: OrderItem, cx: ViewContext) => void,
): ElementBuilder => {
  const { state } = facade;
  const orders = state.queue?.orders ?? [];
  const { history } = partitionOrdersForBoard(orders);
  const filtered = filterHistoryOrders(history, state.historyFilter);
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(state.historyPage, totalPages - 1);
  if (page !== state.historyPage) facade.selectHistoryPage(page);
  const start = page * PAGE_SIZE;
  const pageItems = filtered.slice(start, start + PAGE_SIZE);

  return v_flex()
    .flex_1()
    .min_h(0)
    .px(20)
    .py(16)
    .gap(12)
    .child(
      h_flex()
        .gap(6)
        .items_center()
        .flex_wrap()
        .children(
          HISTORY_FILTERS.map((status) => {
            const count =
              status === 'all'
                ? history.length
                : history.filter((o) => o.status === status).length;
            return button(
              `history-filter-${status}`,
              `${status} (${count})`,
              p,
              (_e, cx) => {
                facade.selectHistoryFilter(status);
                cx.notify();
              },
              { active: state.historyFilter === status },
            );
          }),
        ),
    )
    .child(
      v_flex()
        .flex_1()
        .min_h(0)
        .gap(7)
        .overflow_y_scroll()
        .when(filtered.length === 0, (el) =>
          el.child(
            div()
              .p(24)
              .rounded(4)
              .border_1()
              .border_color(p.border)
              .bg(p.panel)
              .text_size(12.5)
              .text_color(p.dim)
              .child(
                state.historyFilter === 'all'
                  ? 'No archived orders.'
                  : `No orders with status "${state.historyFilter}".`,
              ),
          ),
        )
        .children(
          pageItems.map((order) =>
            renderHistoryRow(facade, order, p, onOpenPrPreview),
          ),
        ),
    )
    .when(total > 0, (el) =>
      el.child(
        h_flex()
          .w_full()
          .flex_none()
          .pt(6)
          .gap(8)
          .items_center()
          .border_t(1)
          .border_color(p.border)
          .child(
            div()
              .text_size(11)
              .text_color(p.dim)
              .child(
                `Showing ${start + 1}-${Math.min(start + PAGE_SIZE, total)} of ${total}`,
              ),
          )
          .child(div().flex_1())
          .child(
            button(
              'history-page-prev',
              'Prev',
              p,
              (_e, cx) => {
                facade.selectHistoryPage(Math.max(0, page - 1));
                cx.notify();
              },
              { disabled: page <= 0 },
            ),
          )
          .child(
            div()
              .px(8)
              .text_size(11)
              .text_color(p.muted)
              .child(`Page ${page + 1} / ${totalPages}`),
          )
          .child(
            button(
              'history-page-next',
              'Next',
              p,
              (_e, cx) => {
                facade.selectHistoryPage(Math.min(totalPages - 1, page + 1));
                cx.notify();
              },
              { disabled: page >= totalPages - 1 },
            ),
          ),
      ),
    );
};
