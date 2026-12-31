import { div } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Palette } from '../../configuration/palette.ts';
import type { DashboardFacade } from '../../core/facade.ts';
import type { PlanCounts } from '../../domain/plans.ts';
import { normalizeHost } from '../../domain/plans.ts';

export type PlanHeaderProps = {
  id: string;
  collapseKey: string;
  planId: string;
  counts: PlanCounts;
  ownerHost: string | null;
  showUnclaimed?: boolean;
  actions?: ElementBuilder[];
};

export const renderHostBadge = (
  host: string | null | undefined,
  p: Palette,
  opts: {
    prefix?: string;
    claimedByOther?: boolean;
    unclaimedLabel?: string;
  } = {},
): ElementBuilder | null => {
  const normalized = normalizeHost(host);
  if (normalized === null) {
    if (!opts.unclaimedLabel) return null;
    return div()
      .flex_none()
      .px(5)
      .py(1)
      .rounded(2)
      .border_1()
      .border_color(p.border)
      .bg(p.inset)
      .text_size(9.5)
      .text_color(p.dim)
      .child(opts.unclaimedLabel);
  }
  const text = opts.prefix ? `${opts.prefix}${normalized}` : normalized;
  return div()
    .flex_none()
    .px(5)
    .py(1)
    .rounded(2)
    .border_1()
    .border_color(opts.claimedByOther ? p.shuBorder : p.border)
    .bg(opts.claimedByOther ? p.shuSoft : p.inset)
    .text_size(9.5)
    .text_color(opts.claimedByOther ? p.shu : p.muted)
    .child(text);
};

export const renderPlanGroup = (
  facade: DashboardFacade,
  props: PlanHeaderProps,
  p: Palette,
  children: ElementBuilder[],
  claimedByOther = false,
): ElementBuilder => {
  const collapsed = Boolean(facade.state.collapsedPlans[props.collapseKey]);
  const hostBadge = renderHostBadge(props.ownerHost, p, {
    prefix: 'host: ',
    claimedByOther,
    unclaimedLabel: props.showUnclaimed ? 'unclaimed' : undefined,
  });

  return v_flex()
    .id(`plan-group-${props.id}`)
    .w_full()
    .flex_none()
    .gap(5)
    .rounded(4)
    .border_1()
    .border_color(claimedByOther ? p.shuBorder : p.borderStrong)
    .bg(p.panel)
    .p(6)
    .child(
      h_flex()
        .id(`plan-header-${props.id}`)
        .w_full()
        .gap(6)
        .items_center()
        .flex_wrap()
        .px(4)
        .py(2)
        .cursor_pointer()
        .hover((s) => s.bg(p.panelHover))
        .on_click((_e, cx) => {
          facade.togglePlanCollapsed(props.collapseKey);
          cx.notify();
        })
        .child(
          div()
            .flex_none()
            .text_size(10)
            .text_color(p.dim)
            .child(collapsed ? '>' : 'v'),
        )
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(11)
            .font_semibold()
            .text_color(p.ink)
            .child(props.planId),
        )
        .child(
          div()
            .flex_none()
            .px(5)
            .py(1)
            .rounded(2)
            .bg(p.inset)
            .text_size(9.5)
            .font_medium()
            .text_color(p.muted)
            .child(`${props.counts.done}/${props.counts.total}`),
        )
        .when(props.counts.running > 0, (el) =>
          el.child(
            div()
              .flex_none()
              .px(5)
              .py(1)
              .rounded(2)
              .bg(p.aizomeSoft)
              .text_size(9.5)
              .font_medium()
              .text_color(p.aizome)
              .child(`${props.counts.running} running`),
          ),
        )
        .when(hostBadge !== null, (el) => el.child(hostBadge!)),
    )
    .when(Boolean(props.actions && props.actions.length > 0), (el) =>
      el.child(
        h_flex()
          .w_full()
          .px(4)
          .gap(6)
          .items_center()
          .flex_wrap()
          .children(props.actions ?? []),
      ),
    )
    .when(!collapsed && children.length > 0, (el) =>
      el.child(v_flex().w_full().gap(6).children(children)),
    );
};
