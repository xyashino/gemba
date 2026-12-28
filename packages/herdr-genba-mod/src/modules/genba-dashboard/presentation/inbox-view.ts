import { div } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Palette } from '../configuration/palette.ts';
import { inboxTone } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import { sortInboxFiles } from '../domain/format.ts';
import type { InboxFile } from '../domain/models.ts';
import { button, runAsync } from './primitives.ts';

const renderInboxRow = (
  facade: DashboardFacade,
  file: InboxFile,
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const selected = state.selectedInboxPath === file.path;
  const tone = inboxTone(p, file.state);

  return h_flex()
    .id(`inbox-${file.slug}`)
    .w_full()
    .flex_none()
    .rounded(4)
    .border_1()
    .border_color(selected ? p.kin : p.border)
    .bg(selected ? p.panelSelected : p.panel)
    .overflow_hidden()
    .items_center()
    .cursor_pointer()
    .hover((s) => s.bg(p.panelHover))
    .on_click((_e, cx) => {
      facade.selectInboxPath(file.path);
      cx.notify();
    })
    .child(div().w(3).h(40).flex_none().bg(tone.fg))
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .px(12)
        .py(8)
        .gap(8)
        .items_center()
        .child(
          div()
            .w(78)
            .flex_none()
            .px(6)
            .py(2)
            .rounded(2)
            .bg(tone.bg)
            .text_size(10)
            .text_color(tone.fg)
            .child(file.state),
        )
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(1)
            .child(
              div()
                .truncate()
                .text_size(12)
                .font_medium()
                .text_color(p.ink)
                .child(file.slug),
            )
            .child(
              div()
                .truncate()
                .text_size(10.5)
                .text_color(file.error ? p.shu : p.dim)
                .child(file.error ?? file.title ?? file.path),
            ),
        )
        .when(Boolean(file.line), (el) =>
          el.child(
            div()
              .px(6)
              .py(1)
              .rounded(2)
              .border_1()
              .border_color(p.border)
              .bg(p.inset)
              .text_size(10)
              .text_color(p.dim)
              .child(file.line),
          ),
        )
        .when(file.state === 'ready', (el) =>
          el.child(
            button(
              `inbox-add-${file.slug}`,
              'Add',
              p,
              (e, cx) => {
                e?.stop_propagation?.();
                cx.stop_propagation();
                runAsync(cx, (notify) =>
                  facade.act(
                    `Add ${file.slug}`,
                    ['orders', 'import', file.path],
                    notify,
                  ),
                );
              },
              { active: true, disabled: Boolean(state.busy) },
            ),
          ),
        ),
    );
};

const renderInboxPreview = (
  facade: DashboardFacade,
  file: InboxFile | null,
  p: Palette,
): ElementBuilder => {
  if (!file) {
    return v_flex()
      .w(360)
      .flex_none()
      .h_full()
      .p(16)
      .rounded(4)
      .border_1()
      .border_color(p.border)
      .bg(p.panel)
      .child(
        div()
          .text_size(12)
          .text_color(p.dim)
          .child('Select an inbox file to preview.'),
      );
  }
  const tone = inboxTone(p, file.state);

  return v_flex()
    .w(360)
    .flex_none()
    .h_full()
    .min_h(0)
    .p(14)
    .gap(10)
    .rounded(4)
    .border_1()
    .border_color(p.border)
    .bg(p.panel)
    .child(
      h_flex()
        .gap(8)
        .items_center()
        .child(
          div()
            .px(6)
            .py(2)
            .rounded(2)
            .bg(tone.bg)
            .text_size(10)
            .text_color(tone.fg)
            .child(file.state),
        )
        .child(
          div()
            .flex_1()
            .truncate()
            .text_size(12.5)
            .font_semibold()
            .text_color(p.ink)
            .child(file.slug),
        )
        .when(file.state === 'ready', (el) =>
          el.child(
            button(
              'inbox-preview-add',
              'Add',
              p,
              (_e, cx) =>
                runAsync(cx, (notify) =>
                  facade.act(
                    `Add ${file.slug}`,
                    ['orders', 'import', file.path],
                    notify,
                  ),
                ),
              { active: true, disabled: Boolean(facade.state.busy) },
            ),
          ),
        ),
    )
    .child(
      v_flex()
        .gap(4)
        .p(10)
        .rounded(3)
        .border_1()
        .border_color(p.border)
        .bg(p.inset)
        .text_size(11)
        .child(
          h_flex()
            .gap(8)
            .child(div().w(68).text_color(p.dim).child('slug'))
            .child(div().flex_1().text_color(p.ink).child(file.slug)),
        )
        .child(
          h_flex()
            .gap(8)
            .child(div().w(68).text_color(p.dim).child('line'))
            .child(
              div()
                .flex_1()
                .text_color(p.muted)
                .child(file.line ?? '-'),
            ),
        )
        .child(
          h_flex()
            .gap(8)
            .child(div().w(68).text_color(p.dim).child('priority'))
            .child(
              div()
                .flex_1()
                .text_color(p.muted)
                .child(file.priority ?? '-'),
            ),
        )
        .child(
          h_flex()
            .gap(8)
            .child(div().w(68).text_color(p.dim).child('parentSlug'))
            .child(
              div()
                .flex_1()
                .text_color(p.muted)
                .child(file.parentSlug ?? '-'),
            ),
        )
        .when(Boolean(file.error), (el) =>
          el.child(
            h_flex()
              .gap(8)
              .child(div().w(68).text_color(p.shu).child('error'))
              .child(div().flex_1().text_color(p.shu).child(file.error)),
          ),
        ),
    )
    .child(
      div()
        .flex_1()
        .min_h(0)
        .overflow_y_scroll()
        .p(12)
        .rounded(3)
        .border_1()
        .border_color(p.border)
        .bg(p.inset)
        .text_size(11.5)
        .text_color(p.muted)
        .child(file.body || '(no body)'),
    );
};

export const renderInbox = (
  facade: DashboardFacade,
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const files = sortInboxFiles(state.inbox?.files);
  const readyFiles = files.filter((f) => f.state === 'ready');
  const selected =
    files.find((f) => f.path === state.selectedInboxPath) ?? null;

  return v_flex()
    .flex_1()
    .min_h(0)
    .px(20)
    .py(16)
    .gap(12)
    .child(
      h_flex()
        .gap(8)
        .items_center()
        .child(
          div()
            .text_size(11.5)
            .text_color(p.muted)
            .child(
              state.inbox
                ? `${readyFiles.length} ready · ${files.length} files`
                : 'Inbox unavailable',
            ),
        )
        .child(div().flex_1())
        .child(
          button(
            'inbox-pull',
            'Pull',
            p,
            (_e, cx) => runAsync(cx, (notify) => facade.pullRepo(notify)),
            { disabled: Boolean(state.busy) },
          ),
        )
        .child(
          button(
            'inbox-add-all',
            'Add all ready',
            p,
            (_e, cx) =>
              runAsync(cx, (notify) =>
                facade.act(
                  'Add all ready',
                  ['orders', 'import', ...readyFiles.map((f) => f.path)],
                  notify,
                ),
              ),
            {
              active: readyFiles.length > 0,
              disabled: readyFiles.length === 0 || Boolean(state.busy),
            },
          ),
        ),
    )
    .when(files.length === 0, (el) =>
      el.child(
        div()
          .p(24)
          .rounded(4)
          .border_1()
          .border_color(p.border)
          .bg(p.panel)
          .text_size(12.5)
          .text_color(p.dim)
          .child(
            state.inbox
              ? 'No order files found in orders/.'
              : 'Unable to load genba orders inbox --json.',
          ),
      ),
    )
    .when(files.length > 0, (el) =>
      el.child(
        h_flex()
          .flex_1()
          .min_h(0)
          .gap(12)
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .min_h(0)
              .gap(7)
              .overflow_y_scroll()
              .children(files.map((file) => renderInboxRow(facade, file, p))),
          )
          .child(renderInboxPreview(facade, selected, p)),
      ),
    );
};
