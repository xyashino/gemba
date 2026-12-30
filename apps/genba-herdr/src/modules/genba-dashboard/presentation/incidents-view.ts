import { div } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Palette } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import { button, confirmButton, runAsync } from './primitives.ts';

export const renderIncidents = (
  facade: DashboardFacade,
  p: Palette,
): ElementBuilder => {
  const { state } = facade;

  return v_flex()
    .flex_1()
    .min_h(0)
    .px(20)
    .py(16)
    .gap(10)
    .overflow_y_scroll()
    .when(state.incidents.length === 0, (el) =>
      el.child(
        h_flex()
          .p(24)
          .gap(10)
          .items_center()
          .rounded(4)
          .border_1()
          .border_color(p.border)
          .bg(p.panel)
          .child(div().size(8).rounded(4).bg(p.hisui))
          .child(
            div()
              .text_size(12.5)
              .text_color(p.muted)
              .child('All lines clear, no open incidents.'),
          ),
      ),
    )
    .children(
      state.incidents.map((inc) =>
        h_flex()
          .flex_none()
          .rounded(4)
          .border_1()
          .border_color(p.shuBorder)
          .bg(p.panel)
          .overflow_hidden()
          .child(div().w(4).flex_none().bg(p.shu))
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .p(14)
              .gap(10)
              .child(
                h_flex()
                  .gap(8)
                  .items_center()
                  .child(
                    div()
                      .px(5)
                      .py(1)
                      .rounded(2)
                      .bg(p.shu)
                      .text_size(10)
                      .font_semibold()
                      .text_color(p.sealInk)
                      .child('!'),
                  )
                  .child(
                    div()
                      .text_size(12.5)
                      .font_semibold()
                      .text_color(p.ink)
                      .child(inc.id),
                  )
                  .child(
                    div()
                      .px(6)
                      .py(1)
                      .rounded(2)
                      .bg(p.shuSoft)
                      .text_size(10.5)
                      .text_color(p.shu)
                      .child(inc.reason ?? 'incident'),
                  )
                  .child(
                    div()
                      .px(6)
                      .py(1)
                      .rounded(2)
                      .border_1()
                      .border_color(p.border)
                      .bg(p.inset)
                      .text_size(10.5)
                      .text_color(p.dim)
                      .child(`owner: ${inc.triageOwner ?? 'unknown'}`),
                  )
                  .child(div().flex_1())
                  .when(Boolean(inc.issueUrl), (row) =>
                    row.child(
                      div()
                        .id(`inc-url-${inc.id}`)
                        .text_size(11)
                        .text_color(p.kin)
                        .cursor_pointer()
                        .hover((s) => s.text_color(p.ink))
                        .on_click(() => facade.openUrl(inc.issueUrl!))
                        .child(inc.issueUrl),
                    ),
                  ),
              )
              .child(
                div()
                  .text_size(11.5)
                  .text_color(p.muted)
                  .child((inc.summary ?? '').slice(0, 600)),
              )
              .when(inc.triageOwner === 'supervisor', (row) =>
                row.child(
                  h_flex()
                    .gap(8)
                    .child(
                      button(
                        `inc-retry-${inc.id}`,
                        'Retry step',
                        p,
                        (_e, cx) =>
                          runAsync(cx, (notify) =>
                            facade.act(
                              `Retry ${inc.id}`,
                              ['incident', 'resolve', inc.id, 'retry_step'],
                              notify,
                            ),
                          ),
                        { disabled: Boolean(state.busy) },
                      ),
                    )
                    .child(
                      confirmButton(
                        facade,
                        `inc-scratch-${inc.id}`,
                        `inc-scratch:${inc.id}`,
                        'Restart scratch',
                        'Confirm restart?',
                        p,
                        (cx) =>
                          runAsync(cx, (notify) =>
                            facade.act(
                              `Restart ${inc.id}`,
                              [
                                'incident',
                                'resolve',
                                inc.id,
                                'restart_from_scratch',
                              ],
                              notify,
                            ),
                          ),
                        { disabled: Boolean(state.busy) },
                      ),
                    )
                    .child(
                      confirmButton(
                        facade,
                        `inc-cancel-${inc.id}`,
                        `inc-cancel:${inc.id}`,
                        'Cancel',
                        'Confirm cancel?',
                        p,
                        (cx) =>
                          runAsync(cx, (notify) =>
                            facade.act(
                              `Cancel ${inc.id}`,
                              ['incident', 'resolve', inc.id, 'cancel'],
                              notify,
                            ),
                          ),
                        { danger: true, disabled: Boolean(state.busy) },
                      ),
                    ),
                ),
              ),
          ),
      ),
    );
};
