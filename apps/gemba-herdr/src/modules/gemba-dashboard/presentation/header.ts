import { div, svg } from 'gpui-kit';
import type { ElementBuilder, ViewContext } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { spaces } from 'herdr';
import { REBASE_TIMEOUT_MS } from '../configuration/constraints.ts';
import type { Palette } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import {
  canStartFactory,
  connectionStatusLabel,
  isConnectionLive,
  isMachineGated,
} from '../domain/connection-fsm.ts';
import { summarizeRebase } from '../domain/format.ts';
import {
  discoverTargets,
  formatTargetLabel,
  groupTargetsByMachine,
  isSameTarget,
} from '../domain/targets.ts';
import { button, confirmButton, runAsync } from './primitives.ts';

export const renderTargetPopover = (
  facade: DashboardFacade,
  p: Palette,
): ElementBuilder => {
  const active = facade.target();
  const groups = groupTargetsByMachine(discoverTargets(spaces()));

  return div()
    .id('target-picker-backdrop')
    .absolute()
    .top(0)
    .left(0)
    .size_full()
    .on_click((_e, cx) => {
      facade.closeTargetPicker();
      cx.notify();
    })
    .child(
      v_flex()
        .id('target-picker-popover')
        .absolute()
        .top(44)
        .left(204)
        .min_w(260)
        .max_w(420)
        .max_h(360)
        .p(6)
        .gap(4)
        .border_1()
        .border_b(2)
        .border_r(2)
        .border_color(p.borderStrong)
        .bg(p.panel)
        .overflow_y_scroll()
        .on_click((e, cx) => {
          e.stop_propagation?.();
          cx.stop_propagation();
        })
        .when(groups.length === 0, (el) =>
          el.child(
            div()
              .px(8)
              .py(6)
              .text_size(11.5)
              .text_color(p.dim)
              .child('No open spaces with folders found.'),
          ),
        )
        .children(
          groups.map((group) =>
            v_flex()
              .w_full()
              .gap(2)
              .child(
                div()
                  .px(8)
                  .pt(6)
                  .pb(2)
                  .text_size(10)
                  .font_semibold()
                  .text_color(p.dim)
                  .child(group.label),
              )
              .children(
                group.targets.map((target, index) => {
                  const selected = isSameTarget(active, target);
                  return h_flex()
                    .id(`target-opt-${group.machine ?? 'local'}-${index}`)
                    .w_full()
                    .px(8)
                    .py(5)
                    .gap(8)
                    .items_center()
                    .border_1()
                    .border_color(selected ? p.kin : '#00000000')
                    .bg(selected ? p.kinSoft : '#00000000')
                    .cursor_pointer()
                    .hover((s) => s.bg(selected ? p.kinSoft : p.buttonHover))
                    .on_click((e, cx) => {
                      e.stop_propagation?.();
                      cx.stop_propagation();
                      runAsync(cx, (notify) =>
                        facade.selectTarget(
                          { machine: target.machine, cwd: target.cwd },
                          notify,
                        ),
                      );
                    })
                    .child(
                      v_flex()
                        .flex_1()
                        .min_w(0)
                        .gap(1)
                        .child(
                          div()
                            .truncate()
                            .text_size(11.5)
                            .font_medium()
                            .text_color(selected ? p.kin : p.ink)
                            .child(target.label),
                        )
                        .child(
                          div()
                            .truncate()
                            .text_size(10)
                            .text_color(p.dim)
                            .child(target.cwd),
                        ),
                    )
                    .when(selected, (row) =>
                      row.child(div().flex_none().size(6).bg(p.kin)),
                    );
                }),
              ),
          ),
        ),
    );
};

export const renderHeader = (
  facade: DashboardFacade,
  p: Palette,
  onOpenNewOrder: (cx: ViewContext) => void,
): ElementBuilder => {
  const { state } = facade;
  const activeTarget = facade.target();
  const targetLabel = formatTargetLabel(activeTarget);
  const cells = state.queue?.cells ?? [];
  const cellCount = state.queue?.desired ?? cells.length;
  const busyLabel = state.busy
    ? `${state.busy}...`
    : facade.isLoading
      ? connectionStatusLabel(state.connection)
      : null;
  const connLabel = connectionStatusLabel(state.connection);
  const connColor = isConnectionLive(state.connection)
    ? p.hisui
    : isMachineGated(state.connection) || state.connection.state === 'error'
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
                )
                .child(div().w(1).h(14).bg(p.borderStrong))
                .child(
                  h_flex()
                    .id('target-picker-trigger')
                    .px(8)
                    .py(3)
                    .gap(6)
                    .items_center()
                    .border_1()
                    .border_b(2)
                    .border_r(2)
                    .border_color(state.targetPickerOpen ? p.kin : p.border)
                    .bg(state.targetPickerOpen ? p.kinSoft : p.inset)
                    .cursor_pointer()
                    .hover((s) => s.border_color(p.kin).bg(p.buttonHover))
                    .tooltip(activeTarget.cwd ?? targetLabel)
                    .on_click((_e, cx) => {
                      facade.toggleTargetPicker();
                      cx.notify();
                    })
                    .child(
                      div()
                        .max_w(260)
                        .truncate()
                        .text_size(11.5)
                        .font_medium()
                        .text_color(state.targetPickerOpen ? p.kin : p.ink)
                        .child(targetLabel),
                    )
                    .child(
                      div()
                        .text_size(9.5)
                        .text_color(p.dim)
                        .child(state.targetPickerOpen ? '▴' : '▾'),
                    ),
                ),
            )
            .child(
              h_flex()
                .gap(8)
                .items_center()
                .when(Boolean(busyLabel), (el) =>
                  el.child(
                    div().text_size(10.5).text_color(p.kin).child(busyLabel),
                  ),
                )
                .when(!busyLabel, (el) =>
                  el.child(
                    div()
                      .text_size(10.5)
                      .text_color(connColor)
                      .child(connLabel),
                  ),
                )
                .when(Boolean(state.version), (el) =>
                  el.child(
                    div()
                      .text_size(10.5)
                      .text_color(p.dim)
                      .child(`· ${(state.version ?? '').split(' ')[0]}`),
                  ),
                ),
            ),
        )
        .child(div().flex_1())
        .child(
          h_flex()
            .px(8)
            .py(3)
            .gap(6)
            .items_center()
            .border_1()
            .border_b(2)
            .border_color(p.border)
            .bg(p.inset)
            .child(div().text_size(10.5).text_color(p.dim).child('Cells'))
            .child(
              button(
                'scale-down',
                '−',
                p,
                (_e, cx) => {
                  const next = Math.max(0, cellCount - 1);
                  runAsync(cx, (notify) =>
                    facade.act('Scale', ['scale', String(next)], notify),
                  );
                },
                { disabled: cellCount === 0 || Boolean(state.busy) },
              ),
            )
            .child(
              div()
                .min_w(20)
                .text_size(12.5)
                .font_semibold()
                .text_color(p.ink)
                .child(String(cellCount)),
            )
            .child(
              button(
                'scale-up',
                '+',
                p,
                (_e, cx) =>
                  runAsync(cx, (notify) =>
                    facade.act(
                      'Scale',
                      ['scale', String(cellCount + 1)],
                      notify,
                    ),
                  ),
                { disabled: Boolean(state.busy) },
              ),
            ),
        )
        .child(
          button(
            'gemba-new-order',
            '+ New Order',
            p,
            (_e, cx) => onOpenNewOrder(cx),
            { active: true, disabled: Boolean(state.busy) },
          ),
        )
        .child(
          button(
            'gemba-pull',
            'Pull',
            p,
            (_e, cx) => runAsync(cx, (notify) => facade.pullRepo(notify)),
            { disabled: Boolean(state.busy) },
          ),
        )
        .child(
          button(
            'gemba-sync',
            'Sync',
            p,
            (_e, cx) =>
              runAsync(cx, (notify) =>
                facade.act('Sync', ['pr', 'sync', '--json'], notify),
              ),
            { disabled: Boolean(state.busy) },
          ),
        )
        .child(
          button(
            'gemba-rebase',
            'Rebase',
            p,
            (_e, cx) =>
              runAsync(cx, (notify) =>
                facade.act('Rebase', ['pr', 'rebase', '--json'], notify, {
                  timeout: REBASE_TIMEOUT_MS,
                  formatNotice: summarizeRebase,
                }),
              ),
            { disabled: Boolean(state.busy) },
          ),
        )
        .child(
          confirmButton(
            facade,
            'gemba-clean',
            'clean',
            'Clean',
            'Confirm clean?',
            p,
            (cx) =>
              runAsync(cx, (notify) =>
                facade.act('Clean', ['clean', '--json'], notify),
              ),
            { disabled: Boolean(state.busy) },
          ),
        )
        .child(
          state.queue === null
            ? canStartFactory(state.connection)
              ? button(
                  'gemba-start',
                  'Start',
                  p,
                  (_e, cx) =>
                    runAsync(cx, (notify) =>
                      facade.act('Start', ['start'], notify),
                    ),
                  { disabled: Boolean(state.busy), active: true },
                )
              : div()
            : confirmButton(
                facade,
                'gemba-stop',
                'stop',
                'Stop',
                'Confirm stop?',
                p,
                (cx) =>
                  runAsync(cx, (notify) =>
                    facade.act('Stop', ['stop'], notify),
                  ),
                { disabled: Boolean(state.busy), danger: true },
              ),
        )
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
