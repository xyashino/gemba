import { div } from 'gpui-kit';
import type { ClickEvent, ElementBuilder, ViewContext } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Palette, Tone } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';

export type ButtonOptions = {
  active?: boolean;
  disabled?: boolean;
  danger?: boolean;
};

export const runAsync = (
  cx: ViewContext,
  task: (notify: () => void) => Promise<void>,
): void => {
  cx.spawn((taskCx) => task(() => taskCx.notify()));
};

export const button = (
  id: string,
  label: string,
  p: Palette,
  onClick: (e: ClickEvent, cx: ViewContext) => void,
  opts: ButtonOptions = {},
): ElementBuilder => {
  const active = Boolean(opts.active);
  const disabled = Boolean(opts.disabled);
  const danger = Boolean(opts.danger);
  const bg = active ? p.kinSoft : danger ? p.shuSoft : p.buttonBg;
  const border = active ? p.kin : danger ? p.shuBorder : p.border;
  const fg = disabled ? p.dim : danger ? p.shu : active ? p.kin : p.muted;
  return div()
    .id(id)
    .px(9)
    .py(4)
    .border_1()
    .border_b(2)
    .border_r(2)
    .border_color(border)
    .bg(bg)
    .text_size(11.5)
    .text_color(fg)
    .when(!disabled, (el) =>
      el
        .cursor_pointer()
        .hover((s) =>
          s
            .bg(p.buttonHover)
            .border_color(danger ? p.shu : p.kin)
            .text_color(danger ? p.shu : p.ink),
        )
        .on_click(onClick),
    )
    .child(label);
};

export const confirmButton = (
  facade: DashboardFacade,
  id: string,
  confirmKey: string,
  label: string,
  confirmLabel: string,
  p: Palette,
  onConfirm: (cx: ViewContext) => void,
  opts: ButtonOptions = {},
): ElementBuilder => {
  const armed = facade.state.confirmKey === confirmKey;
  return button(
    id,
    armed ? confirmLabel : label,
    p,
    (e, cx) => {
      e?.stop_propagation?.();
      cx.stop_propagation();
      if (armed) {
        facade.armConfirm(null);
        onConfirm(cx);
      } else {
        facade.armConfirm(confirmKey);
        cx.notify();
      }
    },
    { ...opts, danger: opts.danger || armed, active: armed && !opts.danger },
  );
};

export const badge = (text: string, tone: Tone): ElementBuilder =>
  div()
    .px(7)
    .py(2)
    .border_1()
    .border_color(tone.fg)
    .bg(tone.bg)
    .text_size(10.5)
    .font_medium()
    .text_color(tone.fg)
    .child(text);

export const sectionCard = (
  p: Palette,
  title: string,
  right: ElementBuilder | null,
  body: ElementBuilder,
): ElementBuilder =>
  v_flex()
    .w_full()
    .border_1()
    .border_b(2)
    .border_r(2)
    .border_color(p.border)
    .bg(p.panel)
    .overflow_hidden()
    .child(
      h_flex()
        .px(12)
        .py(8)
        .gap(8)
        .items_center()
        .bg(p.inset)
        .border_b(1)
        .border_color(p.border)
        .child(
          div().text_size(11.5).font_semibold().text_color(p.ink).child(title),
        )
        .child(div().flex_1())
        .when(Boolean(right), (el) => el.child(right)),
    )
    .child(body);
