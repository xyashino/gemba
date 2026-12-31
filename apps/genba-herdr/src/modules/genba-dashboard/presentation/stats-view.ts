import { div } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { STATS_RANGES, STATUS_ORDER } from '../configuration/constraints.ts';
import type { Palette } from '../configuration/palette.ts';
import { statusTone } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import { formatCost, formatDuration, formatNumber } from '../domain/format.ts';
import { button, runAsync } from './primitives.ts';

const renderStatCard = (
  label: string,
  value: string,
  sub: string,
  accent: string,
  p: Palette,
): ElementBuilder =>
  v_flex()
    .flex_1()
    .min_w(140)
    .rounded(4)
    .border_1()
    .border_color(p.border)
    .bg(p.panel)
    .overflow_hidden()
    .child(div().w_full().h(2).bg(accent))
    .child(
      v_flex()
        .p(14)
        .gap(5)
        .child(div().text_size(11).text_color(p.dim).child(label))
        .child(
          div().text_size(22).font_semibold().text_color(p.ink).child(value),
        )
        .when(Boolean(sub), (el) =>
          el.child(div().text_size(10.5).text_color(p.muted).child(sub)),
        ),
    );

export const renderStats = (
  facade: DashboardFacade,
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const totals = state.stats?.totals;
  const rangeBar = h_flex()
    .gap(6)
    .items_center()
    .children(
      STATS_RANGES.map((range) =>
        button(
          `stats-range-${range.id}`,
          range.label,
          p,
          (_e, cx) =>
            runAsync(cx, (notify) => facade.selectStatsRange(range.id, notify)),
          {
            active: state.statsRange === range.id,
            disabled: Boolean(state.busy),
          },
        ),
      ),
    );

  if (!totals) {
    return v_flex()
      .flex_1()
      .min_h(0)
      .px(20)
      .py(16)
      .gap(12)
      .child(rangeBar)
      .child(
        div()
          .p(24)
          .text_size(12.5)
          .text_color(p.dim)
          .child('No stats available.'),
      );
  }

  const byStatus = totals.ordersByStatus ?? {};
  const usage = totals.usage ?? {};

  return v_flex()
    .flex_1()
    .min_h(0)
    .px(20)
    .py(16)
    .gap(16)
    .overflow_y_scroll()
    .child(rangeBar)
    .child(
      h_flex()
        .gap(10)
        .flex_wrap()
        .child(
          renderStatCard(
            'Orders',
            String(totals.orders ?? 0),
            `${byStatus.delivered ?? 0} delivered · ${byStatus.merged ?? 0} merged`,
            p.kin,
            p,
          ),
        )
        .child(
          renderStatCard(
            'Jobs',
            String(totals.jobs ?? 0),
            `${totals.passedJobs ?? 0} passed · ${totals.failedJobs ?? 0} failed`,
            p.hisui,
            p,
          ),
        )
        .child(
          renderStatCard(
            'Retries',
            String(totals.retries ?? 0),
            `${totals.envErrorJobs ?? 0} env errors`,
            p.shu,
            p,
          ),
        )
        .child(
          renderStatCard(
            'Duration',
            formatDuration(totals.durationMs),
            '',
            p.aizome,
            p,
          ),
        )
        .child(
          renderStatCard(
            'Cost',
            formatCost(totals.costUsd),
            `${formatNumber(usage.inputTokens)} in / ${formatNumber(usage.outputTokens)} out`,
            p.kin,
            p,
          ),
        ),
    )
    .child(
      v_flex()
        .p(16)
        .gap(12)
        .rounded(4)
        .border_1()
        .border_color(p.border)
        .bg(p.panel)
        .child(
          div().text_size(12).text_color(p.muted).child('Orders by status'),
        )
        .child(
          h_flex()
            .gap(8)
            .flex_wrap()
            .children(
              STATUS_ORDER.map((status) => {
                const tone = statusTone(p, status);
                return h_flex()
                  .px(10)
                  .py(7)
                  .gap(8)
                  .items_center()
                  .rounded(3)
                  .border_1()
                  .border_color(p.border)
                  .bg(p.inset)
                  .child(div().w(3).h(14).rounded(1).bg(tone.fg))
                  .child(
                    div().text_size(11.5).text_color(p.muted).child(status),
                  )
                  .child(
                    div()
                      .text_size(12.5)
                      .font_semibold()
                      .text_color(p.ink)
                      .child(String(byStatus[status] ?? 0)),
                  );
              }),
            ),
        ),
    );
};
