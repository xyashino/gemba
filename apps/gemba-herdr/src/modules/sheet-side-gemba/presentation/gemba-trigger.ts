import { div, type ElementBuilder, type ViewContext } from 'gpui-kit';
import { h_flex } from 'gpui-base';

const TRIGGER_ID = 'sheet-gemba-dashboard';
const TRIGGER_TOOLTIP = 'Open or focus Gemba dashboard';
const ACCENT = '#D14836';
const ACCENT_BORDER_IDLE = '#D1483699';
const ACCENT_BG_IDLE = '#D1483622';
const ACCENT_BG_HOVER = '#D1483638';
const ACTIVE_TEXT = '#FAF3E6';

export type GembaTopTriggerOptions = {
  narrow: boolean;
  active: boolean;
  onOpen: (cx: ViewContext) => void;
};

export const renderGembaTopTrigger = ({
  narrow,
  active,
  onOpen,
}: GembaTopTriggerOptions): ElementBuilder => {
  const trigger = h_flex()
    .id(TRIGGER_ID)
    .flex_none()
    .items_center()
    .justify_center()
    .border_1()
    .border_b(2)
    .border_r(2)
    .border_color(active ? ACCENT : ACCENT_BORDER_IDLE)
    .bg(active ? ACCENT : ACCENT_BG_IDLE)
    .text_color(active ? ACTIVE_TEXT : ACCENT)
    .cursor_pointer()
    .tooltip(TRIGGER_TOOLTIP)
    .hover((s) => s.border_color(ACCENT).bg(active ? ACCENT : ACCENT_BG_HOVER))
    .on_click((_e, cx) => {
      cx.stop_propagation();
      onOpen(cx);
    });

  if (narrow) {
    return h_flex()
      .flex_none()
      .mt(4)
      .justify_center()
      .child(trigger.w(32).h(26).text_size(10).font_semibold().child('現場'));
  }

  return trigger
    .mx(8)
    .mt(6)
    .h(28)
    .px(8)
    .gap(7)
    .child(
      div()
        .flex_none()
        .px(3)
        .py(1)
        .border_1()
        .border_color(active ? '#FAF3E688' : ACCENT_BORDER_IDLE)
        .text_size(10)
        .font_semibold()
        .child('現場'),
    )
    .child(
      div().flex_1().truncate().text_size(12.5).font_semibold().child('GEMBA'),
    );
};
