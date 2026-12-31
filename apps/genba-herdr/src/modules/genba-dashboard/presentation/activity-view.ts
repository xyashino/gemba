import { div } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { run, spaces } from 'herdr';
import { parseGenbaSpace } from '../../../shared/domain/genba-space.ts';
import { ACTIVITY_FILTERS } from '../configuration/constraints.ts';
import { activityTone } from '../configuration/palette.ts';
import type { Palette } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import { isConnectionBusySending } from '../domain/connection-fsm.ts';
import type { ActivityEvent, ActivityFilter } from '../domain/models.ts';
import { badge, button, runAsync } from './primitives.ts';

const FILTER_LABELS: Record<ActivityFilter, string> = {
  all: 'All',
  cell: 'Cell',
  order: 'Order',
};

const filterEvents = (
  events: readonly ActivityEvent[],
  filter: ActivityFilter,
): ActivityEvent[] => {
  if (filter === 'order') return events.filter((ev) => Boolean(ev.orderSlug));
  if (filter === 'cell') return events.filter((ev) => !ev.orderSlug);
  return events.slice();
};

const findCellSpaceId = (
  facade: DashboardFacade,
  cellId: string,
): string | null => {
  const { machine } = facade.target();
  const match = spaces().find(
    (s) =>
      (s.machine ?? null) === machine &&
      parseGenbaSpace(s.name)?.cell === cellId,
  );
  return match?.id ?? null;
};

const formatTime = (iso: string): string =>
  iso.length >= 19 ? iso.slice(11, 19) : iso;

export const renderActivity = (
  facade: DashboardFacade,
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const visible = filterEvents(state.activity, state.activityFilter);

  return v_flex()
    .flex_1()
    .min_h(0)
    .px(20)
    .py(16)
    .gap(12)
    .overflow_y_scroll()
    .child(
      h_flex()
        .gap(6)
        .items_center()
        .children(
          ACTIVITY_FILTERS.map((filter) =>
            button(
              `activity-filter-${filter}`,
              FILTER_LABELS[filter],
              p,
              (_e, cx) => {
                facade.selectActivityFilter(filter);
                cx.notify();
              },
              { active: state.activityFilter === filter },
            ),
          ),
        )
        .child(div().flex_1())
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(div().size(6).rounded(3).bg(p.hisui))
            .child(
              div()
                .text_size(11)
                .text_color(p.dim)
                .child(`${visible.length} events · 3s live`),
            ),
        )
        .child(
          button(
            'activity-refresh',
            'Refresh',
            p,
            (_e, cx) =>
              runAsync(cx, (notify) =>
                facade.refresh(notify, { forceSnapshot: true }),
              ),
            { disabled: isConnectionBusySending(state.connection) },
          ),
        ),
    )
    .when(visible.length === 0, (el) =>
      el.child(
        h_flex()
          .p(24)
          .gap(10)
          .items_center()
          .rounded(4)
          .border_1()
          .border_color(p.border)
          .bg(p.panel)
          .child(div().size(8).rounded(4).bg(p.dim))
          .child(
            div()
              .text_size(12.5)
              .text_color(p.muted)
              .child(
                state.activity.length === 0
                  ? 'No cell activity recorded yet.'
                  : 'No events match this filter.',
              ),
          ),
      ),
    )
    .when(visible.length > 0, (el) =>
      el.child(
        v_flex()
          .w_full()
          .rounded(4)
          .border_1()
          .border_color(p.border)
          .bg(p.panel)
          .overflow_hidden()
          .children(
            visible.map((ev, index) => {
              const spaceId = findCellSpaceId(facade, ev.cellId);
              return h_flex()
                .id(`activity-row-${index}`)
                .px(12)
                .py(8)
                .gap(10)
                .items_center()
                .when(index > 0, (row) =>
                  row.border_t(1).border_color(p.border),
                )
                .child(
                  div()
                    .w(60)
                    .flex_none()
                    .text_size(11)
                    .text_color(p.dim)
                    .child(formatTime(ev.timestamp)),
                )
                .child(badge(ev.kind, activityTone(p, ev.kind)))
                .child(
                  div()
                    .id(`activity-cell-${index}-${ev.cellId}`)
                    .px(6)
                    .py(1)
                    .rounded(2)
                    .border_1()
                    .border_color(spaceId ? p.kinMuted : p.border)
                    .bg(p.inset)
                    .text_size(10.5)
                    .text_color(spaceId ? p.kin : p.muted)
                    .when(Boolean(spaceId), (cellEl) =>
                      cellEl
                        .cursor_pointer()
                        .tooltip(`Jump to ${ev.cellId}`)
                        .hover((s) => s.border_color(p.kin).text_color(p.ink))
                        .on_click(() => {
                          if (spaceId) run('space.select', { id: spaceId });
                        }),
                    )
                    .child(ev.cellId),
                )
                .when(Boolean(ev.orderSlug), (row) =>
                  row.child(
                    div()
                      .px(6)
                      .py(1)
                      .rounded(2)
                      .bg(p.aizomeSoft)
                      .text_size(10.5)
                      .text_color(p.aizome)
                      .child(ev.orderSlug),
                  ),
                )
                .when(Boolean(ev.stationId), (row) =>
                  row.child(
                    div()
                      .text_size(10.5)
                      .text_color(p.muted)
                      .child(ev.stationId),
                  ),
                )
                .child(
                  div()
                    .flex_1()
                    .min_w(0)
                    .truncate()
                    .text_size(11.5)
                    .text_color(p.ink)
                    .child(ev.summary),
                );
            }),
          ),
      ),
    );
};
