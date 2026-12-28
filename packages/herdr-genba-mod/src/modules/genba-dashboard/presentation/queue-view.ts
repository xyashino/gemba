import { div } from 'gpui-kit';
import type { ElementBuilder, ViewContext } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { run, spaces } from 'herdr';
import type { HerdrSpace } from 'herdr';
import {
  PAGE_SIZE,
  REBASE_TIMEOUT_MS,
  STATUS_FILTERS,
} from '../configuration/constraints.ts';
import type { Palette } from '../configuration/palette.ts';
import { statusTone } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import { summarizeRebase } from '../domain/format.ts';
import type { OrderItem } from '../domain/models.ts';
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

const renderOrderRow = (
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
  const canCancel =
    order.status === 'queued' ||
    order.status === 'running' ||
    order.status === 'blocked';
  const canRebase = order.status === 'delivered' && Boolean(order.prNumber);
  const canPreview =
    Boolean(order.prNumber) &&
    (order.status === 'delivered' || order.status === 'blocked');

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
        .id(`order-${order.slug}`)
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
            .when(Boolean(order.prNumber), (el) =>
              el.child(
                div()
                  .text_size(11)
                  .font_medium()
                  .text_color(p.kin)
                  .child(`#${order.prNumber}`),
              ),
            )
            .when(canPreview, (el) =>
              el.child(
                button(
                  `row-preview-pr-${order.slug}`,
                  'Preview PR',
                  p,
                  (_e, cx) => {
                    cx.stop_propagation();
                    onOpenPrPreview(order, cx);
                  },
                ),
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
                  button(
                    `preview-pr-${order.slug}`,
                    'Preview PR',
                    p,
                    (_e, cx) => onOpenPrPreview(order, cx),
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
                          ['rebase', order.slug, '--json'],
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

export const renderQueue = (
  facade: DashboardFacade,
  p: Palette,
  onOpenPrPreview: (order: OrderItem, cx: ViewContext) => void,
): ElementBuilder => {
  const { state } = facade;
  const { machine } = facade.target();
  const orders = state.queue?.orders ?? [];
  const filtered = (
    state.filter === 'all'
      ? orders
      : orders.filter((o) => o.status === state.filter)
  )
    .slice()
    .reverse();
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(state.page, totalPages - 1);
  if (page !== state.page) facade.selectPage(page);
  const start = page * PAGE_SIZE;
  const pageItems = filtered.slice(start, start + PAGE_SIZE);
  const cells = state.queue?.cells ?? [];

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
          STATUS_FILTERS.map((status) => {
            const count =
              status === 'all'
                ? orders.length
                : orders.filter((o) => o.status === status).length;
            return button(
              `filter-${status}`,
              `${status} (${count})`,
              p,
              (_e, cx) => {
                facade.selectFilter(status);
                cx.notify();
              },
              { active: state.filter === status },
            );
          }),
        ),
    )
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
                state.filter === 'all'
                  ? 'No orders in queue.'
                  : `No orders with status "${state.filter}".`,
              ),
          ),
        )
        .children(
          pageItems.map((order) =>
            renderOrderRow(facade, order, p, onOpenPrPreview),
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
              'page-prev',
              'Prev',
              p,
              (_e, cx) => {
                facade.selectPage(Math.max(0, page - 1));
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
              'page-next',
              'Next',
              p,
              (_e, cx) => {
                facade.selectPage(Math.min(totalPages - 1, page + 1));
                cx.notify();
              },
              { disabled: page >= totalPages - 1 },
            ),
          ),
      ),
    );
};
