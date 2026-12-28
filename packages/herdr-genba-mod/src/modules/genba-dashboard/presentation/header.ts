import { div, svg } from 'gpui-kit';
import type { ElementBuilder, ViewContext } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import {
  REBASE_TIMEOUT_MS,
  UPDATE_TIMEOUT_MS,
} from '../configuration/constraints.ts';
import type { Palette } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import { summarizeRebase } from '../domain/format.ts';
import { button, confirmButton, runAsync } from './primitives.ts';

export const renderHeader = (
  facade: DashboardFacade,
  p: Palette,
  onOpenNewOrder: (cx: ViewContext) => void,
): ElementBuilder => {
  const { state } = facade;
  const { machine } = facade.target();
  const cells = state.queue?.cells ?? [];
  const cellCount = state.queue?.desired ?? cells.length;
  const busyLabel = state.busy
    ? `${state.busy}...`
    : state.loading
      ? 'Loading...'
      : null;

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
            .gap(1)
            .child(
              h_flex()
                .gap(8)
                .items_baseline()
                .child(
                  div()
                    .text_size(16)
                    .font_semibold()
                    .text_color(p.ink)
                    .child('GENBA'),
                )
                .child(div().text_size(11).text_color(p.kin).child('Floor')),
            )
            .child(
              h_flex()
                .gap(8)
                .items_center()
                .child(
                  div()
                    .text_size(11)
                    .text_color(p.muted)
                    .child(machine ?? 'This computer'),
                )
                .when(Boolean(state.version), (el) =>
                  el.child(
                    div()
                      .text_size(10.5)
                      .text_color(p.dim)
                      .child(`· ${(state.version ?? '').split(' ')[0]}`),
                  ),
                )
                .when(Boolean(busyLabel), (el) =>
                  el.child(
                    div().text_size(10.5).text_color(p.kin).child(busyLabel),
                  ),
                ),
            ),
        )
        .child(div().flex_1())
        .when(Boolean(state.updateInfo), (el) => {
          const latest = state.updateInfo?.latest ?? '';
          const tag = latest.startsWith('v') ? latest : `v${latest}`;
          return el.child(
            confirmButton(
              facade,
              'genba-update',
              'update',
              `Update ${tag}`,
              'Confirm update?',
              p,
              (cx) =>
                runAsync(cx, (notify) =>
                  facade.act('Update', ['update'], notify, {
                    timeout: UPDATE_TIMEOUT_MS,
                    onSuccess: () => facade.clearUpdateInfo(),
                  }),
                ),
              { disabled: Boolean(state.busy) },
            ),
          );
        })
        .child(
          h_flex()
            .px(8)
            .py(3)
            .gap(6)
            .items_center()
            .rounded(3)
            .border_1()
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
            'genba-new-order',
            '+ New Order',
            p,
            (_e, cx) => onOpenNewOrder(cx),
            { active: true, disabled: Boolean(state.busy) },
          ),
        )
        .child(
          button(
            'genba-pull',
            'Pull',
            p,
            (_e, cx) => runAsync(cx, (notify) => facade.pullRepo(notify)),
            { disabled: Boolean(state.busy) },
          ),
        )
        .child(
          button(
            'genba-sync',
            'Sync',
            p,
            (_e, cx) =>
              runAsync(cx, (notify) =>
                facade.act('Sync', ['sync', '--json'], notify),
              ),
            { disabled: Boolean(state.busy) },
          ),
        )
        .child(
          button(
            'genba-rebase',
            'Rebase',
            p,
            (_e, cx) =>
              runAsync(cx, (notify) =>
                facade.act('Rebase', ['rebase', '--json'], notify, {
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
            'genba-clean',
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
            ? button(
                'genba-start',
                'Start',
                p,
                (_e, cx) =>
                  runAsync(cx, (notify) =>
                    facade.act('Start', ['start'], notify),
                  ),
                { disabled: Boolean(state.busy), active: true },
              )
            : confirmButton(
                facade,
                'genba-stop',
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
            'genba-refresh',
            'Refresh',
            p,
            (_e, cx) => {
              facade.armConfirm(null);
              runAsync(cx, (notify) => facade.refresh(notify));
            },
            { disabled: Boolean(state.busy) },
          ),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .h(8)
        .overflow_hidden()
        .child(
          svg('mods/genba-dashboard/art/kumiko.svg')
            .w_full()
            .h(8)
            .text_color(p.border),
        ),
    );
};
