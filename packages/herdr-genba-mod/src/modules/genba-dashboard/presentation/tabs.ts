import { div } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { TABS } from '../configuration/constraints.ts';
import type { Palette } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import { partitionOrdersForBoard } from '../domain/board.ts';
import { runAsync } from './primitives.ts';

export const renderTabs = (
  facade: DashboardFacade,
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const { activeCount, history } = partitionOrdersForBoard(
    state.queue?.orders ?? [],
  );
  const readyCount = (state.inbox?.files ?? []).filter(
    (f) => f.state === 'ready',
  ).length;
  const incCount = state.incidents.length;
  const doctorFailCount = state.doctor?.failCount ?? 0;

  return h_flex()
    .w_full()
    .flex_none()
    .px(20)
    .gap(16)
    .items_center()
    .bg(p.header)
    .border_b(1)
    .border_color(p.border)
    .children(
      TABS.map((item) => {
        const count =
          item.id === 'queue'
            ? activeCount
            : item.id === 'history'
              ? history.length
              : item.id === 'inbox'
                ? readyCount
                : item.id === 'incidents'
                  ? incCount
                  : item.id === 'doctor' && doctorFailCount > 0
                    ? doctorFailCount
                    : null;
        const active = state.tab === item.id;
        const alert =
          (item.id === 'incidents' && incCount > 0) ||
          (item.id === 'doctor' && doctorFailCount > 0);
        const lineColor = active ? (alert ? p.shu : p.kin) : '#00000000';
        return h_flex()
          .id(`tab-${item.id}`)
          .py(10)
          .gap(6)
          .items_center()
          .border_b(2)
          .border_color(lineColor)
          .cursor_pointer()
          .text_size(12)
          .text_color(alert ? p.shu : active ? p.ink : p.muted)
          .hover((s) => s.text_color(alert ? p.shu : p.ink))
          .on_click((_e, cx) => {
            facade.selectTab(item.id);
            if (item.id === 'doctor' && !state.doctor && !state.loadingDoctor) {
              runAsync(cx, (notify) => facade.refreshDoctor(notify));
            }
            cx.notify();
          })
          .child(div().font_medium().child(item.label))
          .when(count !== null, (el) =>
            el.child(
              div()
                .px(5)
                .py(1)
                .rounded(2)
                .bg(alert ? p.shuSoft : p.inset)
                .border_1()
                .border_color(alert ? p.shuBorder : p.border)
                .text_size(10)
                .text_color(alert ? p.shu : p.muted)
                .child(String(count)),
            ),
          );
      }),
    )
    .child(div().flex_1())
    .when(Boolean(state.notice), (el) =>
      el.child(
        div()
          .px(8)
          .py(2)
          .rounded(3)
          .bg(p.hisuiSoft)
          .border_1()
          .border_color(p.hisui)
          .text_size(10.5)
          .text_color(p.hisui)
          .child(state.notice),
      ),
    );
};
