import { div, svg } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { v_flex } from 'gpui-base';
import type { Palette } from '../configuration/palette.ts';
import type { DashboardState } from '../domain/models.ts';

export const renderRail = (
  state: DashboardState,
  p: Palette,
): ElementBuilder => {
  const cells = state.queue?.cells ?? [];
  const hasBlocked = state.incidents.length > 0;
  const hasRunning = (state.queue?.orders ?? []).some(
    (o) => o.status === 'running',
  );
  const lanternColor = hasBlocked
    ? p.shu
    : hasRunning
      ? p.aizome
      : cells.length > 0
        ? p.hisui
        : p.dim;
  return v_flex()
    .w(48)
    .h_full()
    .flex_none()
    .py(14)
    .gap(14)
    .items_center()
    .bg(p.rail)
    .border_r(1)
    .border_color(p.border)
    .child(
      v_flex()
        .size(30)
        .bg(p.shu)
        .border_1()
        .border_b(2)
        .border_r(2)
        .border_color(p.shuBorder)
        .items_center()
        .justify_center()
        .child(
          v_flex()
            .size(22)
            .border_1()
            .border_color('#FAF3E688')
            .items_center()
            .justify_center()
            .text_size(10)
            .font_semibold()
            .text_color(p.sealInk)
            .child('現場'),
        ),
    )
    .child(div().w(16).h(1).bg(p.border))
    .child(
      v_flex()
        .gap(6)
        .items_center()
        .text_size(10.5)
        .text_color(p.kinMuted)
        .children(['G', 'E', 'N', 'B', 'A'].map((ch) => div().child(ch))),
    )
    .child(div().flex_1())
    .child(
      v_flex()
        .gap(4)
        .items_center()
        .tooltip(
          hasBlocked
            ? 'Andon: incident open'
            : hasRunning
              ? 'Active production'
              : 'Floor ready',
        )
        .child(
          v_flex()
            .size(12)
            .border_1()
            .border_color(p.borderStrong)
            .bg(p.inset)
            .items_center()
            .justify_center()
            .child(div().size(6).bg(lanternColor)),
        )
        .child(div().text_size(9).text_color(p.dim).child('andon')),
    )
    .child(div().w(16).h(1).bg(p.border))
    .child(
      svg('mods/gemba-dashboard/art/torii-mon.svg')
        .size(24)
        .text_color(p.kinMuted),
    );
};
