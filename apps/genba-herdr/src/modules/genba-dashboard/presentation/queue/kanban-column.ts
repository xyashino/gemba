import { div } from 'gpui-kit';
import type { ElementBuilder, ViewContext } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Palette } from '../../configuration/palette.ts';
import { statusTone } from '../../configuration/palette.ts';
import type { DashboardFacade } from '../../core/facade.ts';
import type {
  CellSummary,
  KanbanColumnId,
  OrderItem,
} from '../../domain/models.ts';
import { renderKanbanCard } from './order-card.ts';

export type KanbanColumnSpec = {
  id: KanbanColumnId;
  label: string;
};

export const renderKanbanColumn = (
  facade: DashboardFacade,
  col: KanbanColumnSpec,
  items: readonly OrderItem[],
  cells: readonly CellSummary[],
  p: Palette,
  onOpenPrPreview: (order: OrderItem, cx: ViewContext) => void,
): ElementBuilder => {
  const tone = statusTone(p, col.id);
  return v_flex()
    .id(`column-${col.id}`)
    .flex_1()
    .min_w(0)
    .h_full()
    .rounded(4)
    .border_1()
    .border_color(p.border)
    .bg(p.inset)
    .overflow_hidden()
    .child(
      h_flex()
        .w_full()
        .flex_none()
        .px(10)
        .py(8)
        .gap(6)
        .items_center()
        .border_b(1)
        .border_color(p.border)
        .bg(p.panel)
        .child(div().size(7).rounded(4).bg(tone.fg))
        .child(
          div()
            .text_size(11.5)
            .font_semibold()
            .text_color(p.ink)
            .child(col.label),
        )
        .child(div().flex_1())
        .child(
          div()
            .px(6)
            .py(1)
            .rounded(2)
            .bg(tone.bg)
            .text_size(10)
            .font_medium()
            .text_color(tone.fg)
            .child(String(items.length)),
        ),
    )
    .child(
      v_flex()
        .flex_1()
        .min_h(0)
        .p(8)
        .gap(7)
        .overflow_y_scroll()
        .when(items.length === 0, (el) =>
          el.child(
            div().p(12).text_size(11).text_color(p.dim).child('No orders.'),
          ),
        )
        .children(
          items.map((order) =>
            renderKanbanCard(facade, order, cells, p, onOpenPrPreview),
          ),
        ),
    );
};
