import { div } from 'gpui-kit';
import type { ElementBuilder, ViewContext } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { run, spaces } from 'herdr';
import type { HerdrSpace } from 'herdr';
import { KANBAN_COLUMNS } from '../configuration/constraints.ts';
import type { Palette } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import {
  awaitingInboxIssues,
  partitionOrdersForBoard,
} from '../domain/board.ts';
import { isImportableInboxIssue } from '../domain/format.ts';
import type {
  DashboardState,
  InboxIssue,
  OrderItem,
} from '../domain/models.ts';
import { renderAwaitingColumn } from './queue/awaiting-column.ts';
import { renderKanbanColumn } from './queue/kanban-column.ts';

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

export const resolveSelectedQueueItem = (
  state: DashboardState,
): {
  selectedOrder: OrderItem | null;
  selectedInboxIssue: InboxIssue | null;
} => {
  if (state.tab !== 'queue') {
    return { selectedOrder: null, selectedInboxIssue: null };
  }
  const orders = state.queue?.orders ?? [];
  const { columns } = partitionOrdersForBoard(orders);
  const awaitingIssues = awaitingInboxIssues(state.inbox?.issues);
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
  return { selectedOrder, selectedInboxIssue };
};

export const renderQueue = (
  facade: DashboardFacade,
  p: Palette,
  onOpenPrPreview: (order: OrderItem, cx: ViewContext) => void,
  onOpenDetail?: (cx: ViewContext) => void,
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
          renderAwaitingColumn(
            facade,
            awaitingIssues,
            importableAwaitingIssues,
            p,
            onOpenDetail,
          ),
        )
        .children(
          KANBAN_COLUMNS.map((col) =>
            renderKanbanColumn(
              facade,
              col,
              columns[col.id],
              cells,
              p,
              onOpenPrPreview,
              onOpenDetail,
            ),
          ),
        ),
    );
};
