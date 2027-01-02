import { div } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { REBASE_TIMEOUT_MS } from '../../configuration/constraints.ts';
import type { Palette } from '../../configuration/palette.ts';
import { mergeableBadge, statusTone } from '../../configuration/palette.ts';
import type { DashboardFacade } from '../../core/facade.ts';
import { queuedAwaitingLabel } from '../../domain/board.ts';
import {
  formatIssueRef,
  formatOrderUnlockNotice,
  isSafeHttpUrl,
  summarizeRebase,
} from '../../domain/format.ts';
import type { CellSummary, OrderItem } from '../../domain/models.ts';
import { isClaimedByOtherHost, resolveOrderHost } from '../../domain/plans.ts';
import { button, confirmButton, runAsync } from '../primitives.ts';
import { renderHostBadge } from './plan-group.ts';

export const renderKanbanCard = (
  facade: DashboardFacade,
  order: OrderItem,
  cells: readonly CellSummary[],
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const selected = state.selectedSlug === order.slug;
  const isExternalPr = Boolean(order.isExternalPr);
  const tone = statusTone(p, order.status);
  const check = isExternalPr ? null : (state.checksBySlug[order.slug] ?? null);
  const checkTone = check ? statusTone(p, check.state) : null;
  const mergeTone =
    order.mergeable && order.mergeable !== 'unknown'
      ? mergeableBadge(p, order.mergeable)
      : null;
  const awaitingText =
    order.status === 'queued' ? queuedAwaitingLabel(order, cells) : null;
  const canRebase =
    order.status === 'delivered' &&
    !isExternalPr &&
    Boolean(order.prNumber) &&
    order.mergeable === 'conflicting';
  const issueRef = formatIssueRef(order.issueNumber);
  const issueUrl = isSafeHttpUrl(order.issueUrl) ? order.issueUrl : null;
  const prUrl = isSafeHttpUrl(order.prUrl) ? order.prUrl : null;
  const orderHost = isExternalPr
    ? null
    : resolveOrderHost(order, state.inbox?.issues, state.currentHost);
  const isForeignHost =
    !isExternalPr &&
    (Boolean(order.isForeignIssue) ||
      isClaimedByOtherHost(orderHost, state.currentHost));
  const canUnlockForeign =
    isForeignHost &&
    typeof order.issueNumber === 'number' &&
    (order.status === 'queued' ||
      order.status === 'running' ||
      order.status === 'blocked');
  const hostBadge = renderHostBadge(orderHost, p, {
    claimedByOther: isForeignHost,
  });
  const machineRepoLabel =
    !isExternalPr && (order.machineLabel || order.projectName)
      ? [order.machineLabel ?? order.machineId, order.projectName]
          .filter(Boolean)
          .join(' / ')
      : null;
  const cardHeading =
    isExternalPr && order.prNumber ? `PR #${order.prNumber}` : order.slug;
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
    .on_click((_e, cx) =>
      runAsync(cx, (notify) => facade.toggleOrder(order.slug, notify)),
    )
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
            .child(cardHeading),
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
        .when(Boolean(order.prNumber) && !isExternalPr, (el) =>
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
        )
        .when(isExternalPr && Boolean(prUrl), (el) =>
          el.child(
            div()
              .id(`card-pr-${order.slug}`)
              .flex_none()
              .text_size(10.5)
              .font_medium()
              .text_color(p.kin)
              .cursor_pointer()
              .hover((s) => s.text_color(p.ink))
              .on_click((e, cx) => {
                e?.stop_propagation?.();
                cx.stop_propagation();
                facade.openUrl(prUrl!);
              })
              .child('Open ↗'),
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
        .when(Boolean(order.isDraft), (el) =>
          el.child(
            div()
              .px(5)
              .py(1)
              .border_1()
              .border_color(p.border)
              .bg(p.inset)
              .text_size(9.5)
              .text_color(p.dim)
              .child('draft'),
          ),
        )
        .when(Boolean(mergeTone), (el) =>
          el.child(
            div()
              .px(5)
              .py(1)
              .border_1()
              .border_color(mergeTone!.fg)
              .bg(mergeTone!.bg)
              .text_size(9.5)
              .text_color(mergeTone!.fg)
              .child(mergeTone!.label),
          ),
        )
        .when(Boolean(machineRepoLabel), (el) =>
          el.child(
            div()
              .id(`card-machine-repo-${order.slug}`)
              .px(5)
              .py(1)
              .border_1()
              .border_color(p.border)
              .bg(p.inset)
              .text_size(9.5)
              .text_color(p.kin)
              .child(machineRepoLabel ?? ''),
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
        .when(canUnlockForeign, (el) =>
          el.child(
            confirmButton(
              facade,
              `card-unlock-${order.slug}`,
              `unlock-order:${order.issueNumber}`,
              'Unlock',
              'Confirm unlock?',
              p,
              (cx) =>
                runAsync(cx, (notify) =>
                  facade.act(
                    `Unlock #${order.issueNumber}`,
                    ['order', 'unlock', String(order.issueNumber), '--json'],
                    notify,
                    { formatNotice: formatOrderUnlockNotice },
                  ),
                ),
              { danger: true, disabled: Boolean(state.busy) },
            ),
          ),
        )
        .when(Boolean(prUrl), (el) =>
          el.child(
            button(`card-open-pr-${order.slug}`, 'Open PR ↗', p, (e, cx) => {
              e?.stop_propagation?.();
              cx.stop_propagation();
              facade.openUrl(prUrl!);
            }),
          ),
        )
        .when(canRebase, (el) =>
          el.child(
            button(
              `card-rebase-${order.slug}`,
              'AI Rebase',
              p,
              (e, cx) => {
                e?.stop_propagation?.();
                cx.stop_propagation();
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
                );
              },
              { disabled: Boolean(state.busy) },
            ),
          ),
        ),
    );
};
