import { div } from 'gpui-kit';
import type { ElementBuilder, ViewContext } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { run, spaces } from 'herdr';
import type { HerdrSpace } from 'herdr';
import {
  KANBAN_COLUMNS,
  REBASE_TIMEOUT_MS,
} from '../configuration/constraints.ts';
import type { Palette } from '../configuration/palette.ts';
import { inboxTone, statusTone } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import {
  awaitingInboxIssues,
  partitionOrdersForBoard,
  queuedAwaitingLabel,
} from '../domain/board.ts';
import {
  formatIssueRef,
  isImportableInboxIssue,
  isSafeHttpUrl,
  summarizeImport,
  summarizeRebase,
} from '../domain/format.ts';
import type { CellSummary, InboxIssue, OrderItem } from '../domain/models.ts';
import { button, confirmButton, runAsync } from './primitives.ts';

const spaceForCell = (
  machine: string | null,
  cellId: string,
): HerdrSpace | undefined =>
  spaces().find(
    (s) =>
      (s.machine ?? null) === machine &&
      typeof s.name === 'string' &&
      (s.name === cellId || s.name.endsWith(`:${cellId}`)),
  );

const renderAwaitingCard = (
  facade: DashboardFacade,
  issue: InboxIssue,
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const selected = state.selectedInboxIssue === issue.issueNumber;
  const tone = inboxTone(p, issue.state);
  const canImport = isImportableInboxIssue(issue);
  const issueRef = formatIssueRef(issue.issueNumber) ?? `#${issue.issueNumber}`;
  const issueUrl = isSafeHttpUrl(issue.issueUrl) ? issue.issueUrl : null;
  const actionLabel = issue.state === 'updated' ? 'Sync' : 'Add';

  return v_flex()
    .id(`awaiting-${issue.issueNumber}`)
    .w_full()
    .flex_none()
    .p(10)
    .gap(6)
    .rounded(4)
    .border_1()
    .border_color(selected ? p.kin : p.border)
    .bg(selected ? p.panelSelected : p.panel)
    .cursor_pointer()
    .hover((s) => s.bg(p.panelHover))
    .on_click((_e, cx) => {
      facade.selectInboxIssue(issue.issueNumber);
      cx.notify();
    })
    .child(
      h_flex()
        .w_full()
        .gap(6)
        .items_center()
        .child(div().size(6).flex_none().rounded(3).bg(tone.fg))
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(11.5)
            .font_medium()
            .text_color(p.ink)
            .child(issue.slug),
        )
        .child(
          div()
            .id(`awaiting-issue-${issue.issueNumber}`)
            .flex_none()
            .text_size(10)
            .font_medium()
            .text_color(issueUrl ? p.kin : p.dim)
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
        )
        .child(
          div()
            .flex_none()
            .px(5)
            .py(1)
            .rounded(2)
            .bg(tone.bg)
            .text_size(9.5)
            .text_color(tone.fg)
            .child(issue.state),
        ),
    )
    .child(
      div()
        .w_full()
        .truncate()
        .text_size(11)
        .text_color(issue.error ? p.shu : p.muted)
        .child(issue.error ?? issue.title ?? `#${issue.issueNumber}`),
    )
    .child(
      h_flex()
        .w_full()
        .gap(6)
        .items_center()
        .flex_wrap()
        .when(Boolean(issue.line), (el) =>
          el.child(
            div()
              .px(5)
              .py(1)
              .rounded(2)
              .border_1()
              .border_color(p.border)
              .bg(p.inset)
              .text_size(9.5)
              .text_color(p.dim)
              .child(issue.line ?? ''),
          ),
        )
        .child(div().flex_1())
        .when(canImport, (el) =>
          el.child(
            button(
              `awaiting-add-${issue.issueNumber}`,
              actionLabel,
              p,
              (e, cx) => {
                e?.stop_propagation?.();
                cx.stop_propagation();
                runAsync(cx, (notify) =>
                  facade.act(
                    `${actionLabel} #${issue.issueNumber}`,
                    ['order', 'import', `#${issue.issueNumber}`, '--json'],
                    notify,
                    { formatNotice: summarizeImport },
                  ),
                );
              },
              { active: true, disabled: Boolean(state.busy) },
            ),
          ),
        ),
    );
};

const renderSelectedInboxDetail = (
  facade: DashboardFacade,
  issue: InboxIssue,
  p: Palette,
): ElementBuilder => {
  const tone = inboxTone(p, issue.state);
  const canImport = isImportableInboxIssue(issue);
  const issueRef = formatIssueRef(issue.issueNumber) ?? `#${issue.issueNumber}`;
  const issueUrl = isSafeHttpUrl(issue.issueUrl) ? issue.issueUrl : null;
  const actionLabel = issue.state === 'updated' ? 'Sync' : 'Add';

  return v_flex()
    .w_full()
    .flex_none()
    .p(14)
    .gap(10)
    .rounded(4)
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
            .rounded(2)
            .bg(tone.bg)
            .text_size(10.5)
            .text_color(tone.fg)
            .child(issue.state),
        )
        .child(
          div()
            .text_size(12.5)
            .font_medium()
            .text_color(p.ink)
            .child(issue.slug),
        )
        .when(Boolean(issue.title), (row) =>
          row.child(
            div()
              .text_size(12)
              .text_color(p.muted)
              .child(issue.title ?? ''),
          ),
        )
        .child(div().flex_1())
        .when(canImport, (row) =>
          row.child(
            button(
              `awaiting-detail-add-${issue.issueNumber}`,
              actionLabel,
              p,
              (_e, cx) =>
                runAsync(cx, (notify) =>
                  facade.act(
                    `${actionLabel} #${issue.issueNumber}`,
                    ['order', 'import', `#${issue.issueNumber}`, '--json'],
                    notify,
                    { formatNotice: summarizeImport },
                  ),
                ),
              { active: true, disabled: Boolean(facade.state.busy) },
            ),
          ),
        )
        .child(
          button(
            `awaiting-detail-close-${issue.issueNumber}`,
            'Close',
            p,
            (_e, cx) => {
              facade.selectInboxIssue(issue.issueNumber);
              cx.notify();
            },
          ),
        ),
    )
    .child(
      h_flex()
        .gap(12)
        .items_center()
        .flex_wrap()
        .text_size(11)
        .child(
          div()
            .text_color(p.dim)
            .child(`Line: ${issue.line ?? '-'}`),
        )
        .child(
          div()
            .text_color(p.dim)
            .child(`Priority: ${issue.priority ?? '-'}`),
        )
        .child(
          div()
            .text_color(p.dim)
            .child(`Parent: ${issue.parentSlug ?? '-'}`),
        )
        .child(
          div()
            .id(`awaiting-detail-issue-${issue.issueNumber}`)
            .text_color(issueUrl ? p.kin : p.dim)
            .when(Boolean(issueUrl), (node) =>
              node
                .cursor_pointer()
                .hover((s) => s.text_color(p.ink))
                .on_click(() => facade.openUrl(issueUrl!)),
            )
            .child(issueUrl ? `Issue ${issueRef} ↗` : `Issue ${issueRef}`),
        ),
    )
    .when(Boolean(issue.error), (el) =>
      el.child(
        div()
          .p(8)
          .rounded(3)
          .border_1()
          .border_color(p.shuBorder)
          .bg(p.shuSoft)
          .text_size(11)
          .text_color(p.shu)
          .child(issue.error ?? ''),
      ),
    )
    .child(
      div()
        .max_h(180)
        .overflow_y_scroll()
        .p(12)
        .rounded(3)
        .border_1()
        .border_color(p.border)
        .bg(p.inset)
        .text_size(11.5)
        .text_color(p.muted)
        .child((issue.body ?? '').slice(0, 1800) || '(no body)'),
    );
};

const renderKanbanCard = (
  facade: DashboardFacade,
  order: OrderItem,
  cells: readonly CellSummary[],
  p: Palette,
  onOpenPrPreview: (order: OrderItem, cx: ViewContext) => void,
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
  return v_flex()
    .id(`order-${order.slug}`)
    .w_full()
    .flex_none()
    .p(10)
    .gap(6)
    .rounded(4)
    .border_1()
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
        .child(div().size(6).flex_none().rounded(3).bg(tone.fg))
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
              .rounded(2)
              .border_1()
              .border_color(p.border)
              .bg(p.inset)
              .text_size(9.5)
              .text_color(p.dim)
              .child(order.line ?? ''),
          ),
        )
        .when(Boolean(awaitingText), (el) =>
          el.child(
            div()
              .px(5)
              .py(1)
              .rounded(2)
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
              .rounded(2)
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

const renderSelectedDetail = (
  facade: DashboardFacade,
  order: OrderItem,
  p: Palette,
  onOpenPrPreview: (order: OrderItem, cx: ViewContext) => void,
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

  return v_flex()
    .w_full()
    .flex_none()
    .p(14)
    .gap(10)
    .rounded(4)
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
            .rounded(2)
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
            runAsync(cx, (notify) => facade.toggleOrder(order.slug, notify)),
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
        .when(Boolean(waitingOn), (row) =>
          row.child(
            div()
              .px(6)
              .py(1)
              .rounded(2)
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
    .when(steps.length > 0 || state.loadingDetailSlug === order.slug, (box) =>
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
        .max_h(180)
        .overflow_y_scroll()
        .p(12)
        .rounded(3)
        .border_1()
        .border_color(p.border)
        .bg(p.inset)
        .text_size(11.5)
        .text_color(p.muted)
        .child((order.body ?? '').slice(0, 1800) || '(no body)'),
    );
};

export const renderQueue = (
  facade: DashboardFacade,
  p: Palette,
  onOpenPrPreview: (order: OrderItem, cx: ViewContext) => void,
): ElementBuilder => {
  const { state } = facade;
  const { machine } = facade.target();
  const orders = state.queue?.orders ?? [];
  const cells = state.queue?.cells ?? [];
  const { columns } = partitionOrdersForBoard(orders);
  const awaitingIssues = awaitingInboxIssues(state.inbox?.issues);
  const importableAwaitingIssues = awaitingIssues.filter(
    isImportableInboxIssue,
  );
  const selectedOrder = state.selectedSlug
    ? (KANBAN_COLUMNS.flatMap((col) => columns[col.id]).find(
        (o) => o.slug === state.selectedSlug,
      ) ?? null)
    : null;
  const selectedInboxIssue =
    !selectedOrder && state.selectedInboxIssue !== null
      ? (awaitingIssues.find(
          (issue) => issue.issueNumber === state.selectedInboxIssue,
        ) ?? null)
      : null;

  return v_flex()
    .flex_1()
    .min_h(0)
    .px(20)
    .py(16)
    .gap(12)
    .when(cells.length > 0, (el) =>
      el.child(
        h_flex()
          .gap(8)
          .flex_wrap()
          .children(
            cells.map((cell) => {
              const space = spaceForCell(machine, cell.cellId);
              return h_flex()
                .id(`cell-${cell.cellId}`)
                .px(10)
                .py(5)
                .gap(7)
                .items_center()
                .rounded(3)
                .border_1()
                .border_color(p.border)
                .bg(p.panel)
                .text_size(11.5)
                .when(Boolean(space), (row) =>
                  row
                    .cursor_pointer()
                    .tooltip(`Jump to ${cell.cellId}`)
                    .hover((s) => s.bg(p.panelHover).border_color(p.kin))
                    .on_click(() => run('space.select', { id: space!.id })),
                )
                .child(
                  div()
                    .size(6)
                    .rounded(3)
                    .bg(
                      cell.state === 'draining'
                        ? p.kin
                        : cell.state === 'idle'
                          ? p.hisui
                          : p.aizome,
                    ),
                )
                .child(div().font_medium().text_color(p.ink).child(cell.cellId))
                .child(
                  div()
                    .text_size(10.5)
                    .text_color(p.dim)
                    .child(cell.state ?? 'unknown'),
                );
            }),
          ),
      ),
    )
    .child(
      h_flex()
        .flex_1()
        .min_h(0)
        .gap(10)
        .child(
          v_flex()
            .id('column-awaiting')
            .flex_1()
            .min_w(0)
            .h_full()
            .rounded(4)
            .border_1()
            .border_color(p.border)
            .bg(p.inset)
            .overflow_hidden()
            .child(
              h_flex()
                .w_full()
                .flex_none()
                .px(10)
                .py(8)
                .gap(6)
                .items_center()
                .border_b(1)
                .border_color(p.border)
                .bg(p.panel)
                .child(div().size(7).rounded(4).bg(p.muted))
                .child(
                  div()
                    .text_size(11.5)
                    .font_semibold()
                    .text_color(p.ink)
                    .child('Awaiting'),
                )
                .child(div().flex_1())
                .when(importableAwaitingIssues.length > 0, (el) =>
                  el.child(
                    button(
                      'awaiting-add-all',
                      'Add all',
                      p,
                      (_e, cx) =>
                        runAsync(cx, (notify) =>
                          facade.act(
                            'Add all ready',
                            [
                              'order',
                              'import',
                              ...importableAwaitingIssues.map(
                                (issue) => `#${issue.issueNumber}`,
                              ),
                              '--json',
                            ],
                            notify,
                            { formatNotice: summarizeImport },
                          ),
                        ),
                      { active: true, disabled: Boolean(state.busy) },
                    ),
                  ),
                )
                .child(
                  div()
                    .px(6)
                    .py(1)
                    .rounded(2)
                    .bg(p.inset)
                    .text_size(10)
                    .font_medium()
                    .text_color(p.muted)
                    .child(String(awaitingIssues.length)),
                ),
            )
            .child(
              v_flex()
                .flex_1()
                .min_h(0)
                .p(8)
                .gap(7)
                .overflow_y_scroll()
                .when(awaitingIssues.length === 0, (el) =>
                  el.child(
                    div()
                      .p(12)
                      .text_size(11)
                      .text_color(p.dim)
                      .child('No awaiting issues.'),
                  ),
                )
                .children(
                  awaitingIssues.map((issue) =>
                    renderAwaitingCard(facade, issue, p),
                  ),
                ),
            ),
        )
        .children(
          KANBAN_COLUMNS.map((col) => {
            const items = columns[col.id];
            const tone = statusTone(p, col.id);
            return v_flex()
              .id(`column-${col.id}`)
              .flex_1()
              .min_w(0)
              .h_full()
              .rounded(4)
              .border_1()
              .border_color(p.border)
              .bg(p.inset)
              .overflow_hidden()
              .child(
                h_flex()
                  .w_full()
                  .flex_none()
                  .px(10)
                  .py(8)
                  .gap(6)
                  .items_center()
                  .border_b(1)
                  .border_color(p.border)
                  .bg(p.panel)
                  .child(div().size(7).rounded(4).bg(tone.fg))
                  .child(
                    div()
                      .text_size(11.5)
                      .font_semibold()
                      .text_color(p.ink)
                      .child(col.label),
                  )
                  .child(div().flex_1())
                  .child(
                    div()
                      .px(6)
                      .py(1)
                      .rounded(2)
                      .bg(tone.bg)
                      .text_size(10)
                      .font_medium()
                      .text_color(tone.fg)
                      .child(String(items.length)),
                  ),
              )
              .child(
                v_flex()
                  .flex_1()
                  .min_h(0)
                  .p(8)
                  .gap(7)
                  .overflow_y_scroll()
                  .when(items.length === 0, (el) =>
                    el.child(
                      div()
                        .p(12)
                        .text_size(11)
                        .text_color(p.dim)
                        .child('No orders.'),
                    ),
                  )
                  .children(
                    items.map((order) =>
                      renderKanbanCard(
                        facade,
                        order,
                        cells,
                        p,
                        onOpenPrPreview,
                      ),
                    ),
                  ),
              );
          }),
        ),
    )
    .when(Boolean(selectedOrder), (el) =>
      el.child(
        renderSelectedDetail(facade, selectedOrder!, p, onOpenPrPreview),
      ),
    )
    .when(Boolean(selectedInboxIssue), (el) =>
      el.child(renderSelectedInboxDetail(facade, selectedInboxIssue!, p)),
    );
};
