import { div } from 'gpui-kit';
import type {
  ElementBuilder,
  FocusHandle,
  KeyEvent,
  ViewContext,
} from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { ORDER_PRIORITIES } from '../configuration/constraints.ts';
import type { Palette } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import { formatIssueRef, slugifyTitle } from '../domain/format.ts';
import type { ModalField } from '../domain/models.ts';
import { button, runAsync } from './primitives.ts';

const handleKeyDown = (
  facade: DashboardFacade,
  e: KeyEvent,
  cx: ViewContext,
): void => {
  const outcome = facade.handleModalKey(e);
  if (outcome === 'ignored') return;
  cx.stop_propagation();
  if (outcome === 'submit') {
    runAsync(cx, (notify) => facade.submitNewOrder(notify));
    return;
  }
  if (outcome === 'paste') {
    if (typeof cx.read_from_clipboard !== 'function') return;
    const pasted = cx.read_from_clipboard();
    if (pasted && typeof pasted === 'object' && 'then' in pasted) {
      cx.spawn(async (taskCx) => {
        try {
          facade.pasteIntoModal(await pasted);
        } catch {
          // Ignore clipboard read failures.
        }
        taskCx.notify();
      });
    } else {
      facade.pasteIntoModal(pasted);
      cx.notify();
    }
    return;
  }
  cx.notify();
};

const renderTextField = (
  facade: DashboardFacade,
  modalFocus: FocusHandle | null,
  id: string,
  label: string,
  field: ModalField,
  placeholder: string,
  p: Palette,
  multiline = false,
): ElementBuilder => {
  const { state } = facade;
  const focused = state.newOrderField === field;
  const value = state.newOrderDraft[field] ?? '';

  return v_flex()
    .gap(4)
    .child(div().text_size(11).text_color(p.muted).child(label))
    .child(
      div()
        .id(id)
        .w_full()
        .when(multiline, (el) => el.h(120).overflow_y_scroll())
        .px(10)
        .py(7)
        .rounded(3)
        .border_1()
        .border_color(focused ? p.kin : p.border)
        .bg(p.inset)
        .cursor_pointer()
        .text_size(12)
        .text_color(value ? p.ink : p.dim)
        .on_click((_e, cx) => {
          facade.setNewOrderField(field);
          modalFocus?.focus?.();
          cx.notify();
        })
        .child(
          value
            ? `${value}${focused ? '|' : ''}`
            : `${placeholder}${focused ? '|' : ''}`,
        ),
    );
};

export const renderNewOrderModal = (
  facade: DashboardFacade,
  modalFocus: FocusHandle | null,
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const lines = state.inbox?.lines ?? [];
  const knownOrders = state.queue?.orders ?? [];
  const derivedSlug = slugifyTitle(state.newOrderDraft.title.trim());
  const activeLine = state.newOrderDraft.line || lines[0] || '';

  return div()
    .id('new-order-backdrop')
    .absolute()
    .top(0)
    .left(0)
    .size_full()
    .bg('#00000099')
    .flex()
    .items_center()
    .justify_center()
    .child(
      v_flex()
        .id('new-order-modal')
        .when(Boolean(modalFocus), (el) => el.track_focus(modalFocus!))
        .on_key_down((e, cx) => handleKeyDown(facade, e, cx))
        .w(620)
        .max_h(640)
        .p(18)
        .gap(12)
        .rounded(5)
        .border_1()
        .border_color(p.borderStrong)
        .bg(p.panelSelected)
        .overflow_y_scroll()
        .child(
          h_flex()
            .items_center()
            .child(
              div()
                .text_size(14)
                .font_semibold()
                .text_color(p.ink)
                .child('Create Issue Order'),
            )
            .child(div().flex_1())
            .child(
              button('modal-close', 'Close', p, (_e, cx) => {
                facade.closeNewOrder();
                cx.notify();
              }),
            ),
        )
        .child(
          renderTextField(
            facade,
            modalFocus,
            'field-title',
            'Title *',
            'title',
            'Short single-line title',
            p,
          ),
        )
        .child(
          renderTextField(
            facade,
            modalFocus,
            'field-slug',
            'Slug override (optional)',
            'slug',
            derivedSlug || 'auto-from-title',
            p,
          ),
        )
        .child(
          v_flex()
            .gap(4)
            .child(div().text_size(11).text_color(p.muted).child('Line *'))
            .child(
              h_flex()
                .gap(6)
                .flex_wrap()
                .when(lines.length === 0, (el) =>
                  el.child(
                    div()
                      .text_size(11)
                      .text_color(p.shu)
                      .child('No lines found from inbox.'),
                  ),
                )
                .children(
                  lines.map((line) =>
                    button(
                      `line-${line}`,
                      line,
                      p,
                      (_e, cx) => {
                        facade.setNewOrderLine(line);
                        cx.notify();
                      },
                      { active: activeLine === line },
                    ),
                  ),
                ),
            ),
        )
        .child(
          v_flex()
            .gap(4)
            .child(div().text_size(11).text_color(p.muted).child('Priority'))
            .child(
              h_flex()
                .gap(6)
                .flex_wrap()
                .children(
                  ORDER_PRIORITIES.map((priority) =>
                    button(
                      `priority-${priority}`,
                      priority,
                      p,
                      (_e, cx) => {
                        facade.setNewOrderPriority(priority);
                        cx.notify();
                      },
                      { active: state.newOrderDraft.priority === priority },
                    ),
                  ),
                ),
            ),
        )
        .child(
          v_flex()
            .gap(6)
            .child(
              renderTextField(
                facade,
                modalFocus,
                'field-parent',
                'Depends on (optional, #<issue> or slug)',
                'parent',
                '#42 or order-slug',
                p,
              ),
            )
            .when(knownOrders.length > 0, (el) =>
              el.child(
                h_flex()
                  .gap(6)
                  .flex_wrap()
                  .max_h(72)
                  .overflow_y_scroll()
                  .child(
                    button(
                      'parent-none',
                      'none',
                      p,
                      (_e, cx) => {
                        facade.setNewOrderParent('');
                        cx.notify();
                      },
                      { active: !state.newOrderDraft.parent },
                    ),
                  )
                  .children(
                    knownOrders.map((order) => {
                      const ref = formatIssueRef(order.issueNumber);
                      const value = ref ?? order.slug;
                      const label = ref ? `${ref} ${order.slug}` : order.slug;
                      return button(
                        `parent-${order.slug}`,
                        label,
                        p,
                        (_e, cx) => {
                          facade.setNewOrderParent(value);
                          cx.notify();
                        },
                        {
                          active:
                            state.newOrderDraft.parent === value ||
                            state.newOrderDraft.parent === order.slug,
                        },
                      );
                    }),
                  ),
              ),
            ),
        )
        .child(
          renderTextField(
            facade,
            modalFocus,
            'field-body',
            'Body (markdown, Enter for newline)',
            'body',
            'Describe objective and acceptance criteria...',
            p,
            true,
          ),
        )
        .when(Boolean(state.newOrderError), (el) =>
          el.child(
            div()
              .p(8)
              .rounded(3)
              .border_1()
              .border_color(p.shuBorder)
              .bg(p.shuSoft)
              .text_size(11.5)
              .text_color(p.shu)
              .child(state.newOrderError),
          ),
        )
        .child(
          h_flex()
            .gap(8)
            .items_center()
            .child(
              div()
                .text_size(10.5)
                .text_color(p.dim)
                .child('Tab next field · Ctrl/Cmd+Enter submit · Esc close'),
            )
            .child(div().flex_1())
            .child(
              button(
                'modal-cancel',
                'Cancel',
                p,
                (_e, cx) => {
                  facade.closeNewOrder();
                  cx.notify();
                },
                { disabled: state.busy === 'Create order' },
              ),
            )
            .child(
              button(
                'modal-submit',
                state.busy === 'Create order'
                  ? 'Creating issue...'
                  : 'Create Issue & Queue',
                p,
                (_e, cx) =>
                  runAsync(cx, (notify) => facade.submitNewOrder(notify)),
                { active: true, disabled: Boolean(state.busy) },
              ),
            ),
        ),
    );
};
