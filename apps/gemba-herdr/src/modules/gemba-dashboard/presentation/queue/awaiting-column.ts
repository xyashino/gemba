import { div } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Palette } from '../../configuration/palette.ts';
import { inboxTone } from '../../configuration/palette.ts';
import type { DashboardFacade } from '../../core/facade.ts';
import {
  formatCloseIssueNotice,
  formatIssueRef,
  isImportableInboxIssue,
  isSafeHttpUrl,
  summarizeImport,
} from '../../domain/format.ts';
import type { InboxIssue } from '../../domain/models.ts';
import {
  computePlanSummary,
  formatPlanImportNotice,
  formatPlanUnlockNotice,
  groupByPlan,
  isClaimedByOtherHost,
  normalizeHost,
} from '../../domain/plans.ts';
import { button, confirmButton, runAsync } from '../primitives.ts';
import { renderHostBadge, renderPlanGroup } from './plan-group.ts';

const renderAwaitingCard = (
  facade: DashboardFacade,
  issue: InboxIssue,
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const selected = state.selectedInboxIssue === issue.issueNumber;
  const tone = inboxTone(p, issue.state);
  const canImport = isImportableInboxIssue(issue);
  const issueRef = formatIssueRef(issue.issueNumber) ?? `#${issue.issueNumber}`;
  const issueUrl = isSafeHttpUrl(issue.issueUrl) ? issue.issueUrl : null;
  const actionLabel = issue.state === 'updated' ? 'Sync' : 'Add';
  const issueHost = normalizeHost(issue.host);
  const claimedByOther = isClaimedByOtherHost(issueHost, state.currentHost);
  const importLabel = claimedByOther ? `Claimed by ${issueHost}` : actionLabel;
  const hostBadge = renderHostBadge(issueHost, p, { claimedByOther });

  return v_flex()
    .id(`awaiting-${issue.issueNumber}`)
    .w_full()
    .flex_none()
    .p(10)
    .gap(6)
    .border_1()
    .border_b(2)
    .border_r(2)
    .border_color(selected ? p.kin : p.border)
    .bg(selected ? p.panelSelected : p.panel)
    .cursor_pointer()
    .hover((s) => s.bg(p.panelHover))
    .on_click((_e, cx) => {
      facade.selectInboxIssue(issue.issueNumber);
      cx.notify();
    })
    .child(
      h_flex()
        .w_full()
        .gap(6)
        .items_center()
        .child(div().size(6).flex_none().bg(tone.fg))
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(11.5)
            .font_medium()
            .text_color(p.ink)
            .child(issue.slug),
        )
        .child(
          div()
            .id(`awaiting-issue-${issue.issueNumber}`)
            .flex_none()
            .text_size(10)
            .font_medium()
            .text_color(issueUrl ? p.kin : p.dim)
            .when(Boolean(issueUrl), (node) =>
              node
                .cursor_pointer()
                .hover((s) => s.text_color(p.ink))
                .on_click((e, cx) => {
                  e?.stop_propagation?.();
                  cx.stop_propagation();
                  facade.openUrl(issueUrl!);
                }),
            )
            .child(issueUrl ? `${issueRef} ↗` : issueRef),
        )
        .child(
          div()
            .flex_none()
            .px(5)
            .py(1)
            .bg(tone.bg)
            .text_size(9.5)
            .text_color(tone.fg)
            .child(issue.state),
        ),
    )
    .child(
      div()
        .w_full()
        .truncate()
        .text_size(11)
        .text_color(issue.error ? p.shu : p.muted)
        .child(issue.error ?? issue.title ?? `#${issue.issueNumber}`),
    )
    .child(
      h_flex()
        .w_full()
        .gap(6)
        .items_center()
        .flex_wrap()
        .when(Boolean(issue.line), (el) =>
          el.child(
            div()
              .px(5)
              .py(1)
              .border_1()
              .border_color(p.border)
              .bg(p.inset)
              .text_size(9.5)
              .text_color(p.dim)
              .child(issue.line ?? ''),
          ),
        )
        .when(hostBadge !== null, (el) => el.child(hostBadge!))
        .child(div().flex_1())
        .when(canImport, (el) =>
          el.child(
            button(
              `awaiting-add-${issue.issueNumber}`,
              importLabel,
              p,
              (e, cx) => {
                e?.stop_propagation?.();
                cx.stop_propagation();
                runAsync(cx, (notify) =>
                  facade.act(
                    `${actionLabel} #${issue.issueNumber}`,
                    ['order', 'import', `#${issue.issueNumber}`, '--json'],
                    notify,
                    { formatNotice: summarizeImport },
                  ),
                );
              },
              {
                active: !claimedByOther,
                disabled: Boolean(state.busy) || claimedByOther,
              },
            ),
          ),
        )
        .child(
          confirmButton(
            facade,
            `awaiting-close-${issue.issueNumber}`,
            `close-issue:${issue.issueNumber}`,
            'Close issue',
            'Confirm close?',
            p,
            (cx) =>
              runAsync(cx, (notify) =>
                facade.act(
                  `Close #${issue.issueNumber}`,
                  ['order', 'close', `#${issue.issueNumber}`, '--json'],
                  notify,
                  {
                    formatNotice: formatCloseIssueNotice,
                    onSuccess: () => {
                      if (state.selectedInboxIssue === issue.issueNumber) {
                        facade.selectInboxIssue(issue.issueNumber);
                      }
                    },
                  },
                ),
              ),
            {
              danger: true,
              disabled: Boolean(state.busy) || claimedByOther,
            },
          ),
        ),
    );
};

export const renderAwaitingColumn = (
  facade: DashboardFacade,
  awaitingIssues: readonly InboxIssue[],
  importableAwaitingIssues: readonly InboxIssue[],
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const allInboxIssues = state.inbox?.issues ?? awaitingIssues;
  const importableForHost = importableAwaitingIssues.filter(
    (issue) => !isClaimedByOtherHost(issue.host, state.currentHost),
  );
  const grouped = groupByPlan(awaitingIssues);
  return v_flex()
    .id('column-awaiting')
    .flex_1()
    .min_w(0)
    .h_full()
    .border_1()
    .border_b(2)
    .border_r(2)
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
        .child(div().size(7).bg(p.muted))
        .child(
          div()
            .text_size(11.5)
            .font_semibold()
            .text_color(p.ink)
            .child('Awaiting'),
        )
        .child(div().flex_1())
        .when(importableForHost.length > 0, (el) =>
          el.child(
            button(
              'awaiting-add-all',
              'Add all',
              p,
              (_e, cx) =>
                runAsync(cx, (notify) =>
                  facade.act(
                    'Add all ready',
                    [
                      'order',
                      'import',
                      ...importableForHost.map(
                        (issue) => `#${issue.issueNumber}`,
                      ),
                      '--json',
                    ],
                    notify,
                    { formatNotice: summarizeImport },
                  ),
                ),
              { active: true, disabled: Boolean(state.busy) },
            ),
          ),
        )
        .child(
          div()
            .px(6)
            .py(1)
            .border_1()
            .border_color(p.border)
            .bg(p.inset)
            .text_size(10)
            .font_medium()
            .text_color(p.muted)
            .child(String(awaitingIssues.length)),
        ),
    )
    .child(
      v_flex()
        .flex_1()
        .min_h(0)
        .p(8)
        .gap(7)
        .overflow_y_scroll()
        .when(awaitingIssues.length === 0, (el) =>
          el.child(
            div()
              .p(12)
              .text_size(11)
              .text_color(p.dim)
              .child('No awaiting issues.'),
          ),
        )
        .children(
          grouped.plans.map((plan) => {
            const summary = computePlanSummary(plan.planId, allInboxIssues);
            const ownerHost = summary.ownerHost ?? plan.ownerHost;
            const claimedByOther = isClaimedByOtherHost(
              ownerHost,
              state.currentHost,
            );
            const importLabel = claimedByOther
              ? `Claimed by ${ownerHost}`
              : 'Import plan';
            const actions: ElementBuilder[] = [
              button(
                `awaiting-plan-import-${plan.planId}`,
                importLabel,
                p,
                (e, cx) => {
                  e?.stop_propagation?.();
                  cx.stop_propagation();
                  runAsync(cx, (notify) =>
                    facade.act(
                      `Import plan ${plan.planId}`,
                      ['plan', 'import', plan.planId, '--json'],
                      notify,
                      { formatNotice: formatPlanImportNotice },
                    ),
                  );
                },
                {
                  active: !claimedByOther,
                  disabled: Boolean(state.busy) || claimedByOther,
                },
              ),
            ];
            if (ownerHost !== null) {
              actions.push(
                confirmButton(
                  facade,
                  `awaiting-plan-unlock-${plan.planId}`,
                  `unlock-plan:${plan.planId}`,
                  'Unlock plan',
                  'Confirm unlock?',
                  p,
                  (cx) =>
                    runAsync(cx, (notify) =>
                      facade.act(
                        `Unlock plan ${plan.planId}`,
                        ['plan', 'unlock', plan.planId, '--json'],
                        notify,
                        { formatNotice: formatPlanUnlockNotice },
                      ),
                    ),
                  { danger: true, disabled: Boolean(state.busy) },
                ),
              );
            }
            return renderPlanGroup(
              facade,
              {
                id: `awaiting-${plan.planId}`,
                collapseKey: `awaiting:${plan.planId}`,
                planId: plan.planId,
                counts: summary.counts,
                ownerHost,
                showUnclaimed: true,
                actions,
              },
              p,
              plan.items.map((issue) => renderAwaitingCard(facade, issue, p)),
              claimedByOther,
            );
          }),
        )
        .children(
          grouped.standalone.map((issue) =>
            renderAwaitingCard(facade, issue, p),
          ),
        ),
    );
};
