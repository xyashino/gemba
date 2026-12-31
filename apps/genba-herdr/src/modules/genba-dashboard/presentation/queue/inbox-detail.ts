import { div } from 'gpui-kit';
import type { ElementBuilder, FocusHandle } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Palette } from '../../configuration/palette.ts';
import { inboxTone } from '../../configuration/palette.ts';
import type { DashboardFacade } from '../../core/facade.ts';
import {
  formatIssueRef,
  isImportableInboxIssue,
  isSafeHttpUrl,
  summarizeImport,
} from '../../domain/format.ts';
import type { InboxIssue } from '../../domain/models.ts';
import { isClaimedByOtherHost, normalizeHost } from '../../domain/plans.ts';
import { button, runAsync } from '../primitives.ts';

export const renderSelectedInboxDetail = (
  facade: DashboardFacade,
  issue: InboxIssue,
  p: Palette,
  detailFocus?: FocusHandle | null,
): ElementBuilder => {
  const tone = inboxTone(p, issue.state);
  const canImport = isImportableInboxIssue(issue);
  const issueRef = formatIssueRef(issue.issueNumber) ?? `#${issue.issueNumber}`;
  const issueUrl = isSafeHttpUrl(issue.issueUrl) ? issue.issueUrl : null;
  const actionLabel = issue.state === 'updated' ? 'Sync' : 'Add';
  const issueHost = normalizeHost(issue.host);
  const claimedByOther = isClaimedByOtherHost(
    issueHost,
    facade.state.currentHost,
  );
  const importLabel = claimedByOther ? `Claimed by ${issueHost}` : actionLabel;

  return div()
    .id(`inbox-detail-overlay-${issue.issueNumber}`)
    .absolute()
    .top(0)
    .left(0)
    .size_full()
    .bg('#00000088')
    .p(24)
    .flex()
    .items_center()
    .justify_center()
    .on_click((_e, cx) => {
      facade.selectInboxIssue(issue.issueNumber);
      cx.notify();
    })
    .on_key_down((e, cx) => {
      if (e.key === 'escape') {
        cx.stop_propagation();
        facade.selectInboxIssue(issue.issueNumber);
        cx.notify();
      }
    })
    .when(Boolean(detailFocus), (el) => el.track_focus(detailFocus!))
    .child(
      v_flex()
        .id(`inbox-detail-modal-${issue.issueNumber}`)
        .w_full()
        .max_w(820)
        .max_h(640)
        .overflow_y_scroll()
        .p(16)
        .gap(12)
        .border_1()
        .border_b(2)
        .border_r(2)
        .border_color(p.borderStrong)
        .bg(p.panelSelected)
        .on_click((_e, cx) => cx.stop_propagation())
        .child(
          h_flex()
            .w_full()
            .gap(10)
            .items_center()
            .flex_wrap()
            .child(
              div()
                .px(6)
                .py(2)
                .bg(tone.bg)
                .text_size(10.5)
                .text_color(tone.fg)
                .child(issue.state),
            )
            .child(
              div()
                .text_size(12.5)
                .font_medium()
                .text_color(p.ink)
                .child(issue.slug),
            )
            .when(Boolean(issue.title), (row) =>
              row.child(
                div()
                  .text_size(12)
                  .text_color(p.muted)
                  .child(issue.title ?? ''),
              ),
            )
            .child(div().flex_1())
            .when(canImport, (row) =>
              row.child(
                button(
                  `awaiting-detail-add-${issue.issueNumber}`,
                  importLabel,
                  p,
                  (_e, cx) =>
                    runAsync(cx, (notify) =>
                      facade.act(
                        `${actionLabel} #${issue.issueNumber}`,
                        ['order', 'import', `#${issue.issueNumber}`, '--json'],
                        notify,
                        { formatNotice: summarizeImport },
                      ),
                    ),
                  {
                    active: !claimedByOther,
                    disabled: Boolean(facade.state.busy) || claimedByOther,
                  },
                ),
              ),
            )
            .child(
              button(
                `awaiting-detail-close-${issue.issueNumber}`,
                'Close',
                p,
                (_e, cx) => {
                  facade.selectInboxIssue(issue.issueNumber);
                  cx.notify();
                },
              ),
            ),
        )
        .child(
          h_flex()
            .gap(12)
            .items_center()
            .flex_wrap()
            .text_size(11)
            .child(
              div()
                .text_color(p.dim)
                .child(`Line: ${issue.line ?? '-'}`),
            )
            .child(
              div()
                .text_color(p.dim)
                .child(`Priority: ${issue.priority ?? '-'}`),
            )
            .child(
              div()
                .text_color(p.dim)
                .child(`Parent: ${issue.parentSlug ?? '-'}`),
            )
            .when(Boolean(issue.planId), (el) =>
              el.child(div().text_color(p.dim).child(`Plan: ${issue.planId}`)),
            )
            .when(issueHost !== null, (el) =>
              el.child(
                div()
                  .text_color(claimedByOther ? p.shu : p.dim)
                  .child(`Host: ${issueHost}`),
              ),
            )
            .child(
              div()
                .id(`awaiting-detail-issue-${issue.issueNumber}`)
                .text_color(issueUrl ? p.kin : p.dim)
                .when(Boolean(issueUrl), (node) =>
                  node
                    .cursor_pointer()
                    .hover((s) => s.text_color(p.ink))
                    .on_click(() => facade.openUrl(issueUrl!)),
                )
                .child(issueUrl ? `Issue ${issueRef} ↗` : `Issue ${issueRef}`),
            ),
        )
        .when(Boolean(issue.error), (el) =>
          el.child(
            div()
              .p(8)
              .border_1()
              .border_color(p.shuBorder)
              .bg(p.shuSoft)
              .text_size(11)
              .text_color(p.shu)
              .child(issue.error ?? ''),
          ),
        )
        .child(
          div()
            .max_h(320)
            .overflow_y_scroll()
            .p(12)
            .border_1()
            .border_color(p.border)
            .bg(p.inset)
            .text_size(11.5)
            .text_color(p.muted)
            .child((issue.body ?? '').slice(0, 1800) || '(no body)'),
        ),
    );
};
