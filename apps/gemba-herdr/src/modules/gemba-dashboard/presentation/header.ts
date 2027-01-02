import { div, svg } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Palette } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import { connectionStatusLabel } from '../domain/connection-fsm.ts';
import { button, runAsync } from './primitives.ts';

export const renderHeader = (
  facade: DashboardFacade,
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const totalMachines = Object.keys(state.machines).length;
  const online = facade.onlineCount();
  const onlineSummary = `${online}/${totalMachines} machines online`;
  const busyLabel = state.busy
    ? `${state.busy}...`
    : facade.isLoading
      ? connectionStatusLabel(state.connection)
      : null;
  const summaryColor =
    totalMachines > 0 && online === totalMachines
      ? p.hisui
      : online === 0 && totalMachines > 0
        ? p.shu
        : p.kin;

  return v_flex()
    .w_full()
    .flex_none()
    .bg(p.header)
    .child(
      h_flex()
        .w_full()
        .px(20)
        .py(13)
        .gap(12)
        .items_center()
        .child(
          v_flex()
            .gap(4)
            .child(
              h_flex()
                .gap(10)
                .items_center()
                .child(
                  h_flex()
                    .gap(8)
                    .items_center()
                    .child(
                      svg('mods/gemba-dashboard/art/gemba-logo.svg')
                        .w(78)
                        .h(16)
                        .text_color(p.ink),
                    )
                    .child(
                      div().text_size(11).text_color(p.kin).child('Floor'),
                    ),
                ),
            )
            .child(
              h_flex()
                .gap(8)
                .items_center()
                .child(
                  div()
                    .id('header-online-count')
                    .text_size(10.5)
                    .text_color(summaryColor)
                    .child(onlineSummary),
                )
                .when(Boolean(busyLabel), (el) =>
                  el.child(
                    div()
                      .text_size(10.5)
                      .text_color(p.kin)
                      .child(`· ${busyLabel}`),
                  ),
                ),
            ),
        )
        .child(div().flex_1())
        .child(
          button(
            'gemba-refresh',
            'Refresh',
            p,
            (_e, cx) => {
              facade.armConfirm(null);
              runAsync(cx, (notify) =>
                facade.refresh(notify, {
                  forceChecks: true,
                  forceSnapshot: true,
                }),
              );
            },
            { disabled: Boolean(state.busy) },
          ),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .h(10)
        .overflow_hidden()
        .child(
          svg('mods/gemba-dashboard/art/kumiko.svg')
            .w_full()
            .h(10)
            .text_color(p.kinMuted),
        ),
    );
};
