import { div } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { REBASE_TIMEOUT_MS } from '../../configuration/constraints.ts';
import type { Palette } from '../../configuration/palette.ts';
import { mergeableBadge, statusTone } from '../../configuration/palette.ts';
import type { DashboardFacade } from '../../core/facade.ts';
import {
  formatIssueRef,
  formatOrderUnlockNotice,
  isSafeHttpUrl,
  summarizeRebase,
} from '../../domain/format.ts';
import type { OrderItem } from '../../domain/models.ts';
import { isClaimedByOtherHost, resolveOrderHost } from '../../domain/plans.ts';
import { button, confirmButton, runAsync } from '../primitives.ts';

export const renderSelectedDetail = (
  facade: DashboardFacade,
  order: OrderItem,
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const isExternalPr = Boolean(order.isExternalPr);
  const tone = statusTone(p, order.status);
  const check = isExternalPr ? null : (state.checksBySlug[order.slug] ?? null);
  const checkTone = check ? statusTone(p, check.state) : null;
  const mergeTone =
    order.mergeable && order.mergeable !== 'unknown'
      ? mergeableBadge(p, order.mergeable)
      : null;
  const detail = isExternalPr ? null : (state.orderDetails[order.slug] ?? null);
  const steps = Array.isArray(detail?.steps) ? detail.steps : [];
  const waitingOn = isExternalPr
    ? null
    : (detail?.waitingOn ?? order.waitingOn ?? null);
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
  const canCancel =
    !isExternalPr &&
    (order.status === 'queued' ||
      order.status === 'running' ||
      order.status === 'blocked');
  const canRebase =
    order.status === 'delivered' &&
    !isExternalPr &&
    Boolean(order.prNumber) &&
    order.mergeable === 'conflicting';
  const issueRef = formatIssueRef(order.issueNumber);
  const issueUrl = isSafeHttpUrl(order.issueUrl) ? order.issueUrl : null;
  const prUrl = isSafeHttpUrl(order.prUrl) ? order.prUrl : null;
  const heading =
    isExternalPr && order.prNumber ? `PR #${order.prNumber}` : order.slug;

  return v_flex()
    .w_full()
    .flex_none()
    .p(14)
    .gap(10)
    .border_1()
    .border_color(p.kin)
    .bg(p.panelSelected)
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
          div().text_size(12.5).font_medium().text_color(p.ink).child(heading),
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
            runAsync(cx, (notify) => facade.toggleOrder(order.slug, notify)),
          ),
        ),
    )
    .child(
      h_flex()
        .gap(10)
        .items_center()
        .flex_wrap()
        .when(!isExternalPr, (row) =>
          row.child(
            div()
              .text_size(11)
              .text_color(p.dim)
              .child(`Priority: ${order.priority ?? 'medium'}`),
          ),
        )
        .when(Boolean(order.isDraft), (row) =>
          row.child(
            div()
              .px(5)
              .py(1)
              .border_1()
              .border_color(p.border)
              .bg(p.inset)
              .text_size(10)
              .text_color(p.dim)
              .child('draft'),
          ),
        )
        .when(Boolean(mergeTone), (row) =>
          row.child(
            div()
              .px(5)
              .py(1)
              .border_1()
              .border_color(mergeTone!.fg)
              .bg(mergeTone!.bg)
              .text_size(10)
              .text_color(mergeTone!.fg)
              .child(mergeTone!.label),
          ),
        )
        .when(Boolean(check && checkTone), (row) =>
          row.child(
            div()
              .px(5)
              .py(1)
              .bg(checkTone!.bg)
              .text_size(10)
              .text_color(checkTone!.fg)
              .child(`CI: ${check!.state}`),
          ),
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
            div().text_size(11).text_color(p.dim).child(`Host: ${orderHost}`),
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
              .child(`waiting on ${waitingOn!.slug} (${waitingOn!.status})`),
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
              .child(issueUrl ? `Issue ${issueRef} ↗` : `Issue ${issueRef}`),
          ),
        )
        .when(Boolean(prUrl), (row) =>
          row.child(
            div()
              .id(`pr-url-${order.slug}`)
              .text_size(11)
              .text_color(p.kin)
              .cursor_pointer()
              .hover((s) => s.text_color(p.ink))
              .on_click(() => facade.openUrl(prUrl!))
              .child(prUrl!),
          ),
        )
        .child(div().flex_1())
        .when(Boolean(prUrl), (row) =>
          row.child(
            button(`open-pr-${order.slug}`, 'Open PR ↗', p, () =>
              facade.openUrl(prUrl!),
            ),
          ),
        )
        .when(canRebase, (row) =>
          row.child(
            button(
              `rebase-${order.slug}`,
              'AI Rebase',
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
        .when(canUnlockForeign, (row) =>
          row.child(
            confirmButton(
              facade,
              `unlock-${order.slug}`,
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
              { danger: true, disabled: Boolean(state.busy) || isForeignHost },
            ),
          ),
        ),
    )
    .when(
      !isExternalPr &&
        (steps.length > 0 || state.loadingDetailSlug === order.slug),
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
    .when(!isExternalPr, (box) =>
      box.child(
        div()
          .max_h(180)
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
