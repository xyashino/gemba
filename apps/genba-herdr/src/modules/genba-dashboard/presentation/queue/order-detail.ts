import { div } from 'gpui-kit';
import type { ElementBuilder, FocusHandle, ViewContext } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { REBASE_TIMEOUT_MS } from '../../configuration/constraints.ts';
import type { Palette } from '../../configuration/palette.ts';
import { statusTone } from '../../configuration/palette.ts';
import type { DashboardFacade } from '../../core/facade.ts';
import {
  formatIssueRef,
  isSafeHttpUrl,
  summarizeRebase,
} from '../../domain/format.ts';
import type { OrderItem } from '../../domain/models.ts';
import { resolveOrderHost } from '../../domain/plans.ts';
import { button, confirmButton, runAsync } from '../primitives.ts';

export const renderSelectedDetail = (
  facade: DashboardFacade,
  order: OrderItem,
  p: Palette,
  onOpenPrPreview: (order: OrderItem, cx: ViewContext) => void,
  detailFocus?: FocusHandle | null,
): ElementBuilder => {
  const { state } = facade;
  const tone = statusTone(p, order.status);
  const detail = state.orderDetails[order.slug] ?? null;
  const steps = Array.isArray(detail?.steps) ? detail.steps : [];
  const waitingOn = detail?.waitingOn ?? order.waitingOn ?? null;
  const canCancel =
    order.status === 'queued' ||
    order.status === 'running' ||
    order.status === 'blocked';
  const canRebase = order.status === 'delivered' && Boolean(order.prNumber);
  const canPreview =
    Boolean(order.prNumber) &&
    (order.status === 'delivered' || order.status === 'blocked');
  const issueRef = formatIssueRef(order.issueNumber);
  const issueUrl = isSafeHttpUrl(order.issueUrl) ? order.issueUrl : null;
  const orderHost = resolveOrderHost(
    order,
    state.inbox?.issues,
    state.currentHost,
  );

  return div()
    .id(`order-detail-overlay-${order.slug}`)
    .absolute()
    .top(0)
    .left(0)
    .size_full()
    .bg('#00000088')
    .p(24)
    .flex()
    .items_center()
    .justify_center()
    .on_click((_e, cx) =>
      runAsync(cx, (notify) => facade.toggleOrder(order.slug, notify)),
    )
    .on_key_down((e, cx) => {
      if (e.key === 'escape') {
        cx.stop_propagation();
        runAsync(cx, (notify) => facade.toggleOrder(order.slug, notify));
      }
    })
    .when(Boolean(detailFocus), (el) => el.track_focus(detailFocus!))
    .child(
      v_flex()
        .id(`order-detail-modal-${order.slug}`)
        .w_full()
        .max_w(820)
        .max_h(640)
        .overflow_y_scroll()
        .p(16)
        .gap(12)
        .border_1()
        .border_b(2)
        .border_r(2)
        .border_color(p.borderStrong)
        .bg(p.panelSelected)
        .on_click((_e, cx) => cx.stop_propagation())
        .child(
          h_flex()
            .w_full()
            .gap(10)
            .items_center()
            .flex_wrap()
            .child(
              div()
                .px(6)
                .py(2)
                .bg(tone.bg)
                .text_size(10.5)
                .text_color(tone.fg)
                .child(order.status),
            )
            .child(
              div()
                .text_size(12.5)
                .font_medium()
                .text_color(p.ink)
                .child(order.slug),
            )
            .when(Boolean(order.title), (row) =>
              row.child(
                div()
                  .text_size(12)
                  .text_color(p.muted)
                  .child(order.title ?? ''),
              ),
            )
            .child(div().flex_1())
            .child(
              button(`detail-close-${order.slug}`, 'Close', p, (_e, cx) =>
                runAsync(cx, (notify) =>
                  facade.toggleOrder(order.slug, notify),
                ),
              ),
            ),
        )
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
            .when(Boolean(order.planId), (row) =>
              row.child(
                div()
                  .text_size(11)
                  .text_color(p.dim)
                  .child(`Plan: ${order.planId}`),
              ),
            )
            .when(orderHost !== null, (row) =>
              row.child(
                div()
                  .text_size(11)
                  .text_color(p.dim)
                  .child(`Host: ${orderHost}`),
              ),
            )
            .when(Boolean(waitingOn), (row) =>
              row.child(
                div()
                  .px(6)
                  .py(1)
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
                  .id(`issue-url-${order.slug}`)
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
                  .id(`pr-url-${order.slug}`)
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
                button(`preview-pr-${order.slug}`, 'Preview PR', p, (_e, cx) =>
                  onOpenPrPreview(order, cx),
                ),
              ),
            )
            .when(canRebase, (row) =>
              row.child(
                button(
                  `rebase-${order.slug}`,
                  'Rebase',
                  p,
                  (_e, cx) =>
                    runAsync(cx, (notify) =>
                      facade.act(
                        `Rebase ${order.slug}`,
                        ['pr', 'rebase', order.slug, '--json'],
                        notify,
                        {
                          timeout: REBASE_TIMEOUT_MS,
                          formatNotice: summarizeRebase,
                        },
                      ),
                    ),
                  { disabled: Boolean(state.busy) },
                ),
              ),
            )
            .when(canCancel, (row) =>
              row.child(
                confirmButton(
                  facade,
                  `cancel-${order.slug}`,
                  `cancel:${order.slug}`,
                  'Cancel order',
                  'Confirm cancel?',
                  p,
                  (cx) =>
                    runAsync(cx, (notify) =>
                      facade.act(
                        `Cancel ${order.slug}`,
                        ['order', 'cancel', order.slug],
                        notify,
                      ),
                    ),
                  { danger: true, disabled: Boolean(state.busy) },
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
                  steps.length === 0 && state.loadingDetailSlug === order.slug,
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
                      .border_1()
                      .border_color(p.border)
                      .bg(p.inset)
                      .text_size(10.5)
                      .child(div().size(6).bg(sTone.fg))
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
            .max_h(320)
            .overflow_y_scroll()
            .p(12)
            .border_1()
            .border_color(p.border)
            .bg(p.inset)
            .text_size(11.5)
            .text_color(p.muted)
            .child((order.body ?? '').slice(0, 1800) || '(no body)'),
        ),
    );
};
