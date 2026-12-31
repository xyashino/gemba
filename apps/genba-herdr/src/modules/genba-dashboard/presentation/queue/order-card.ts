import { div } from 'gpui-kit';
import type { ElementBuilder, ViewContext } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Palette } from '../../configuration/palette.ts';
import { statusTone } from '../../configuration/palette.ts';
import type { DashboardFacade } from '../../core/facade.ts';
import { queuedAwaitingLabel } from '../../domain/board.ts';
import { formatIssueRef, isSafeHttpUrl } from '../../domain/format.ts';
import type { CellSummary, OrderItem } from '../../domain/models.ts';
import { resolveOrderHost } from '../../domain/plans.ts';
import { button, runAsync } from '../primitives.ts';
import { renderHostBadge } from './plan-group.ts';

export const renderKanbanCard = (
  facade: DashboardFacade,
  order: OrderItem,
  cells: readonly CellSummary[],
  p: Palette,
  onOpenPrPreview: (order: OrderItem, cx: ViewContext) => void,
  onOpenDetail?: (cx: ViewContext) => void,
): ElementBuilder => {
  const { state } = facade;
  const selected = state.selectedSlug === order.slug;
  const tone = statusTone(p, order.status);
  const check = state.checksBySlug[order.slug] ?? null;
  const checkTone = check ? statusTone(p, check.state) : null;
  const awaitingText =
    order.status === 'queued' ? queuedAwaitingLabel(order, cells) : null;
  const canPreview =
    Boolean(order.prNumber) &&
    (order.status === 'delivered' || order.status === 'blocked');
  const issueRef = formatIssueRef(order.issueNumber);
  const issueUrl = isSafeHttpUrl(order.issueUrl) ? order.issueUrl : null;
  const prUrl = isSafeHttpUrl(order.prUrl) ? order.prUrl : null;
  const hostBadge = renderHostBadge(
    resolveOrderHost(order, state.inbox?.issues, state.currentHost),
    p,
  );
  return v_flex()
    .id(`order-${order.slug}`)
    .w_full()
    .flex_none()
    .p(10)
    .gap(6)
    .border_1()
    .border_b(2)
    .border_r(2)
    .border_color(selected ? p.kin : p.border)
    .bg(selected ? p.panelSelected : p.panel)
    .cursor_pointer()
    .hover((s) => s.bg(p.panelHover))
    .on_click((_e, cx) => {
      onOpenDetail?.(cx);
      runAsync(cx, (notify) => facade.toggleOrder(order.slug, notify));
    })
    .child(
      h_flex()
        .w_full()
        .gap(6)
        .items_center()
        .child(div().size(6).flex_none().bg(tone.fg))
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(11.5)
            .font_medium()
            .text_color(p.ink)
            .child(order.slug),
        )
        .when(Boolean(issueRef), (el) =>
          el.child(
            div()
              .id(`card-issue-${order.slug}`)
              .flex_none()
              .text_size(10.5)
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
              .id(`card-pr-${order.slug}`)
              .flex_none()
              .text_size(10.5)
              .font_medium()
              .text_color(p.kin)
              .when(Boolean(prUrl), (node) =>
                node
                  .cursor_pointer()
                  .hover((s) => s.text_color(p.ink))
                  .on_click((e, cx) => {
                    e?.stop_propagation?.();
                    cx.stop_propagation();
                    facade.openUrl(prUrl!);
                  }),
              )
              .child(`PR #${order.prNumber}`),
          ),
        ),
    )
    .when(Boolean(order.title), (el) =>
      el.child(
        div()
          .w_full()
          .truncate()
          .text_size(11)
          .text_color(p.muted)
          .child(order.title ?? ''),
      ),
    )
    .child(
      h_flex()
        .w_full()
        .gap(6)
        .items_center()
        .flex_wrap()
        .when(Boolean(order.line), (el) =>
          el.child(
            div()
              .px(5)
              .py(1)
              .border_1()
              .border_color(p.border)
              .bg(p.inset)
              .text_size(9.5)
              .text_color(p.dim)
              .child(order.line ?? ''),
          ),
        )
        .when(hostBadge !== null, (el) => el.child(hostBadge!))
        .when(Boolean(awaitingText), (el) =>
          el.child(
            div()
              .px(5)
              .py(1)
              .bg(order.waitingOn ? p.kinSoft : p.inset)
              .border_1()
              .border_color(order.waitingOn ? p.kinMuted : p.border)
              .text_size(9.5)
              .text_color(order.waitingOn ? p.kin : p.muted)
              .child(awaitingText ?? ''),
          ),
        )
        .when(Boolean(check && checkTone), (el) =>
          el.child(
            div()
              .px(5)
              .py(1)
              .bg(checkTone!.bg)
              .text_size(9.5)
              .text_color(checkTone!.fg)
              .child(`CI: ${check!.state}`),
          ),
        )
        .child(div().flex_1())
        .when(canPreview, (el) =>
          el.child(
            button(
              `card-preview-pr-${order.slug}`,
              'Preview PR',
              p,
              (_e, cx) => {
                cx.stop_propagation();
                onOpenPrPreview(order, cx);
              },
            ),
          ),
        ),
    );
};
