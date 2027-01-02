import { div } from 'gpui-kit';
import type { ElementBuilder, ViewContext } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { run, spaces } from 'herdr';
import type { HerdrSpace } from 'herdr';
import { KANBAN_COLUMNS } from '../configuration/constraints.ts';
import type { Palette } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import {
  availableRepoFilters,
  awaitingInboxIssues,
  buildBoardColumns,
  filterBoardOrders,
} from '../domain/board.ts';
import { isImportableInboxIssue } from '../domain/format.ts';
import type { OrderItem } from '../domain/models.ts';
import { button } from './primitives.ts';
import { renderAwaitingColumn } from './queue/awaiting-column.ts';
import { renderSelectedInboxDetail } from './queue/inbox-detail.ts';
import { renderKanbanColumn } from './queue/kanban-column.ts';
import { renderSelectedDetail } from './queue/order-detail.ts';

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

export const renderQueue = (
  facade: DashboardFacade,
  p: Palette,
  onOpenPrPreview: (order: OrderItem, cx: ViewContext) => void,
): ElementBuilder => {
  const { state } = facade;
  const machines = facade.allMachines();
  const mergedOrders = facade.allOrders();
  const repoFilters = availableRepoFilters(mergedOrders, machines);
  const filteredOrders = filterBoardOrders(
    mergedOrders,
    state.selectedMachineFilter,
    state.selectedRepoFilter,
    machines,
  );
  const visibleMachines =
    state.selectedMachineFilter === 'all'
      ? machines
      : machines.filter((m) => m.id === state.selectedMachineFilter);
  const cells = visibleMachines.flatMap((m) =>
    m.cells.map((cell) => ({ ...cell, machineName: m.name })),
  );
  const knownHosts = machines
    .map((m) => m.host)
    .filter((h): h is string => typeof h === 'string' && h.length > 0);
  const { columns } = buildBoardColumns({
    inboxIssues: state.inbox?.issues,
    localOrders: filteredOrders,
    openPrs: state.openPrs,
    currentHost: state.currentHost,
    knownHosts: knownHosts.length > 0 ? knownHosts : undefined,
  });
  const allBoardItems = KANBAN_COLUMNS.flatMap((col) => columns[col.id]);
  const awaitingIssues = awaitingInboxIssues(state.inbox?.issues);
  const importableAwaitingIssues = awaitingIssues.filter(
    isImportableInboxIssue,
  );
  const selectedOrder = state.selectedSlug
    ? (allBoardItems.find((o) => o.slug === state.selectedSlug) ?? null)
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
    .child(
      h_flex()
        .id('queue-filter-bar')
        .gap(8)
        .items_center()
        .flex_wrap()
        .child(
          h_flex()
            .id('queue-machine-filters')
            .gap(4)
            .items_center()
            .flex_wrap()
            .child(
              button(
                'filter-machine-all',
                'All',
                p,
                (_e, cx) => {
                  facade.selectMachineFilter('all');
                  cx.notify();
                },
                { active: state.selectedMachineFilter === 'all' },
              ),
            )
            .children(
              machines.map((m) =>
                button(
                  `filter-machine-${m.id}`,
                  m.label,
                  p,
                  (_e, cx) => {
                    facade.selectMachineFilter(m.id);
                    cx.notify();
                  },
                  { active: state.selectedMachineFilter === m.id },
                ),
              ),
            ),
        )
        .when(repoFilters.length > 0, (row) =>
          row.child(div().w(1).h(14).bg(p.border)).child(
            h_flex()
              .id('queue-repo-filters')
              .gap(4)
              .items_center()
              .flex_wrap()
              .child(
                button(
                  'filter-repo-all',
                  'All repos',
                  p,
                  (_e, cx) => {
                    facade.selectRepoFilter('all');
                    cx.notify();
                  },
                  { active: state.selectedRepoFilter === 'all' },
                ),
              )
              .children(
                repoFilters.map((repo) =>
                  button(
                    `filter-repo-${repo}`,
                    repo,
                    p,
                    (_e, cx) => {
                      facade.selectRepoFilter(repo);
                      cx.notify();
                    },
                    { active: state.selectedRepoFilter === repo },
                  ),
                ),
              ),
          ),
        ),
    )
    .when(cells.length > 0, (el) =>
      el.child(
        h_flex()
          .gap(8)
          .flex_wrap()
          .children(
            cells.map((cell) => {
              const space = spaceForCell(cell.machineName, cell.cellId);
              return h_flex()
                .id(`cell-${cell.machineName ?? 'local'}-${cell.cellId}`)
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
              allBoardItems,
            ),
          ),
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
