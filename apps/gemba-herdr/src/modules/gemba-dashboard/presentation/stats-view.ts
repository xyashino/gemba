import { div } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { STATS_RANGES, STATUS_ORDER } from '../configuration/constraints.ts';
import type { Palette, Tone } from '../configuration/palette.ts';
import { statusTone } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import {
  connectionStatusLabel,
  isConnectionLive,
  isMachineGated,
} from '../domain/connection-fsm.ts';
import { formatCost, formatDuration, formatNumber } from '../domain/format.ts';
import type {
  LineStats,
  MachineSession,
  RunnerModelStats,
  TopOrderStats,
} from '../domain/models.ts';
import { badge, button, runAsync } from './primitives.ts';

const connectionTone = (session: MachineSession, p: Palette): Tone => {
  if (isConnectionLive(session.connection)) {
    return { fg: p.hisui, bg: p.hisuiSoft };
  }
  if (
    isMachineGated(session.connection) ||
    session.connection.state === 'error'
  ) {
    return { fg: p.shu, bg: p.shuSoft };
  }
  return { fg: p.kin, bg: p.kinSoft };
};

const versionLabelOf = (version: string | null): string | null => {
  const trimmed = version?.trim();
  if (!trimmed) return null;
  return trimmed.split(' ')[0] ?? trimmed;
};

const degradedStatsMessageOf = (session: MachineSession): string => {
  const conn = session.connection;
  if (conn.state === 'machine_offline') {
    return `No stats available while offline: ${conn.reason}`;
  }
  if (conn.state === 'needs_login') {
    return `No stats available until logged in: ${conn.command}`;
  }
  if (conn.state === 'no_daemon') {
    return 'No stats available while factory is stopped.';
  }
  if (conn.state === 'error') {
    return `No stats available: ${conn.message}`;
  }
  if (conn.state === 'reconnecting') {
    return `No stats available while reconnecting (attempt ${conn.attempt}).`;
  }
  return 'No stats available while offline / stopped.';
};

const degradedHintOf = (session: MachineSession): string | null => {
  const conn = session.connection;
  if (conn.state === 'machine_offline') return `Offline: ${conn.reason}`;
  if (conn.state === 'needs_login') return `Login required: ${conn.command}`;
  if (conn.state === 'no_daemon') return 'Factory stopped.';
  if (conn.state === 'error') return conn.message;
  if (conn.state === 'reconnecting') {
    return `Reconnecting (attempt ${conn.attempt}): ${conn.reason}`;
  }
  return session.error;
};

const formatPassRate = (rate: number | null | undefined): string => {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return '-';
  return `${Math.round(rate * 100)}%`;
};

const renderStatCard = (
  label: string,
  value: string,
  sub: string,
  accent: string,
  p: Palette,
): ElementBuilder =>
  v_flex()
    .flex_1()
    .min_w(130)
    .border_1()
    .border_color(p.border)
    .bg(p.panel)
    .overflow_hidden()
    .child(div().w_full().h(2).bg(accent))
    .child(
      v_flex()
        .p(12)
        .gap(4)
        .child(div().text_size(11).text_color(p.dim).child(label))
        .child(
          div().text_size(20).font_semibold().text_color(p.ink).child(value),
        )
        .when(Boolean(sub), (el) =>
          el.child(div().text_size(10.5).text_color(p.muted).child(sub)),
        ),
    );

const renderByLineTable = (
  machineId: string,
  rows: readonly LineStats[],
  p: Palette,
): ElementBuilder =>
  v_flex()
    .id(`stats-by-line-${machineId}`)
    .p(12)
    .gap(8)
    .border_1()
    .border_color(p.border)
    .bg(p.inset)
    .child(
      div().text_size(11).font_semibold().text_color(p.muted).child('By line'),
    )
    .children(
      rows.map((row) =>
        h_flex()
          .gap(12)
          .items_center()
          .py(4)
          .border_b(1)
          .border_color(p.border)
          .child(
            div()
              .min_w(100)
              .text_size(11.5)
              .font_medium()
              .text_color(p.ink)
              .child(row.line),
          )
          .child(
            div()
              .min_w(70)
              .text_size(11)
              .text_color(p.muted)
              .child(`${row.orders ?? 0} orders`),
          )
          .child(
            div()
              .min_w(80)
              .text_size(11)
              .text_color(p.muted)
              .child(`${row.jobs ?? 0} jobs`),
          )
          .child(
            div()
              .min_w(60)
              .text_size(11)
              .text_color(p.hisui)
              .child(formatPassRate(row.passRate)),
          )
          .child(
            div()
              .min_w(70)
              .text_size(11)
              .text_color(p.dim)
              .child(`${row.retries ?? 0} retries`),
          )
          .child(
            div()
              .min_w(60)
              .text_size(11)
              .text_color(p.kin)
              .child(`${row.flakyChecks ?? 0} flaky`),
          )
          .child(
            div()
              .min_w(68)
              .text_size(11)
              .text_color(p.muted)
              .child(formatDuration(row.durationMs)),
          )
          .child(div().flex_1())
          .child(
            div()
              .text_size(11)
              .font_semibold()
              .text_color(p.ink)
              .child(formatCost(row.costUsd)),
          ),
      ),
    );

const renderByRunnerModelTable = (
  machineId: string,
  rows: readonly RunnerModelStats[],
  p: Palette,
): ElementBuilder =>
  v_flex()
    .id(`stats-by-runner-${machineId}`)
    .p(12)
    .gap(8)
    .border_1()
    .border_color(p.border)
    .bg(p.inset)
    .child(
      div()
        .text_size(11)
        .font_semibold()
        .text_color(p.muted)
        .child('By runner / model'),
    )
    .children(
      rows.map((row) => {
        const label =
          [row.runner, row.model].filter(Boolean).join(' / ') || 'unknown';
        return h_flex()
          .gap(12)
          .items_center()
          .py(4)
          .border_b(1)
          .border_color(p.border)
          .child(
            div()
              .flex_1()
              .min_w(120)
              .truncate()
              .text_size(11.5)
              .font_medium()
              .text_color(p.ink)
              .child(label),
          )
          .child(
            div()
              .min_w(70)
              .text_size(11)
              .text_color(p.muted)
              .child(`${row.jobs ?? 0} jobs`),
          )
          .child(
            div()
              .min_w(70)
              .text_size(11)
              .text_color(p.shu)
              .child(`${row.failures ?? 0} fail`),
          )
          .child(
            div()
              .min_w(68)
              .text_size(11)
              .text_color(p.dim)
              .child(`${row.envErrorJobs ?? 0} env`),
          )
          .child(
            div()
              .min_w(68)
              .text_size(11)
              .text_color(p.muted)
              .child(formatDuration(row.durationMs)),
          )
          .child(
            div()
              .text_size(11)
              .font_semibold()
              .text_color(p.ink)
              .child(formatCost(row.costUsd)),
          );
      }),
    );

const renderTopOrdersTable = (
  machineId: string,
  rows: readonly TopOrderStats[],
  p: Palette,
): ElementBuilder =>
  v_flex()
    .id(`stats-top-orders-${machineId}`)
    .p(12)
    .gap(8)
    .border_1()
    .border_color(p.border)
    .bg(p.inset)
    .child(
      div()
        .text_size(11)
        .font_semibold()
        .text_color(p.muted)
        .child('Top orders'),
    )
    .children(
      rows.map((row) =>
        h_flex()
          .gap(12)
          .items_center()
          .py(4)
          .border_b(1)
          .border_color(p.border)
          .child(
            div()
              .flex_1()
              .min_w(120)
              .truncate()
              .text_size(11.5)
              .font_medium()
              .text_color(p.ink)
              .child(row.slug),
          )
          .when(Boolean(row.line), (el) =>
            el.child(
              div().min_w(70).text_size(11).text_color(p.dim).child(row.line!),
            ),
          )
          .when(Boolean(row.status), (el) =>
            el.child(badge(row.status!, statusTone(p, row.status!))),
          )
          .child(
            div()
              .min_w(60)
              .text_size(11)
              .text_color(p.muted)
              .child(`${row.jobs ?? 0} jobs`),
          )
          .child(
            div()
              .min_w(68)
              .text_size(11)
              .text_color(p.dim)
              .child(`${row.retries ?? 0} retries`),
          )
          .child(
            div()
              .min_w(68)
              .text_size(11)
              .text_color(p.muted)
              .child(formatDuration(row.durationMs)),
          )
          .child(
            div()
              .text_size(11)
              .font_semibold()
              .text_color(p.ink)
              .child(formatCost(row.costUsd)),
          ),
      ),
    );

const renderMachineStatsCard = (
  session: MachineSession,
  p: Palette,
): ElementBuilder => {
  const live = isConnectionLive(session.connection);
  const version = versionLabelOf(session.version);
  const totals = session.stats?.totals;
  const byStatus = totals?.ordersByStatus ?? {};
  const usage = totals?.usage ?? {};
  const byLine = session.stats?.byLine ?? [];
  const byRunnerModel = session.stats?.byRunnerModel ?? [];
  const topOrders = session.stats?.topOrders ?? [];
  const degradedHint = !live ? degradedHintOf(session) : null;

  return v_flex()
    .id(`stats-machine-card-${session.id}`)
    .w_full()
    .border_1()
    .border_b(2)
    .border_r(2)
    .border_color(p.border)
    .bg(p.panel)
    .child(
      h_flex()
        .px(14)
        .py(10)
        .gap(10)
        .items_center()
        .bg(p.inset)
        .border_b(1)
        .border_color(p.border)
        .child(
          div()
            .id(`stats-machine-name-${session.id}`)
            .text_size(13)
            .font_semibold()
            .text_color(p.ink)
            .child(session.label),
        )
        .when(Boolean(version), (row) =>
          row.child(
            div()
              .id(`stats-machine-version-${session.id}`)
              .text_size(10.5)
              .text_color(p.dim)
              .child(version!),
          ),
        )
        .child(div().flex_1())
        .child(
          badge(
            connectionStatusLabel(session.connection),
            connectionTone(session, p),
          ),
        ),
    )
    .child(
      v_flex()
        .p(14)
        .gap(12)
        .when(!totals, (el) =>
          el.child(
            div()
              .id(`stats-machine-empty-${session.id}`)
              .px(10)
              .py(8)
              .border_1()
              .border_color(
                !live && session.connection.state !== 'no_daemon'
                  ? p.shuBorder
                  : p.border,
              )
              .bg(
                !live && session.connection.state !== 'no_daemon'
                  ? p.shuSoft
                  : p.inset,
              )
              .text_size(11.5)
              .text_color(
                !live && session.connection.state !== 'no_daemon'
                  ? p.shu
                  : p.dim,
              )
              .child(
                live
                  ? 'No stats recorded for the selected range.'
                  : degradedStatsMessageOf(session),
              ),
          ),
        )
        .when(Boolean(totals), (el) =>
          el
            .when(Boolean(degradedHint), (inner) =>
              inner.child(
                div()
                  .id(`stats-machine-hint-${session.id}`)
                  .px(10)
                  .py(6)
                  .border_1()
                  .border_color(
                    session.connection.state === 'no_daemon'
                      ? p.borderStrong
                      : p.shuBorder,
                  )
                  .bg(
                    session.connection.state === 'no_daemon'
                      ? p.kinSoft
                      : p.shuSoft,
                  )
                  .text_size(11)
                  .text_color(
                    session.connection.state === 'no_daemon' ? p.kin : p.shu,
                  )
                  .child(degradedHint!),
              ),
            )
            .child(
              h_flex()
                .gap(10)
                .flex_wrap()
                .child(
                  renderStatCard(
                    'Orders',
                    String(totals?.orders ?? 0),
                    `${byStatus.delivered ?? 0} delivered · ${byStatus.merged ?? 0} merged`,
                    p.kin,
                    p,
                  ),
                )
                .child(
                  renderStatCard(
                    'Jobs',
                    String(totals?.jobs ?? 0),
                    `${totals?.passedJobs ?? 0} passed · ${totals?.failedJobs ?? 0} failed`,
                    p.hisui,
                    p,
                  ),
                )
                .child(
                  renderStatCard(
                    'Retries',
                    String(totals?.retries ?? 0),
                    `${totals?.envErrorJobs ?? 0} env errors`,
                    p.shu,
                    p,
                  ),
                )
                .child(
                  renderStatCard(
                    'Flaky',
                    String(totals?.flakyChecks ?? 0),
                    'flaky checks',
                    p.kin,
                    p,
                  ),
                )
                .child(
                  renderStatCard(
                    'Duration',
                    formatDuration(totals?.durationMs),
                    '',
                    p.aizome,
                    p,
                  ),
                )
                .child(
                  renderStatCard(
                    'Cost',
                    formatCost(totals?.costUsd),
                    `${formatNumber(usage.inputTokens)} in / ${formatNumber(usage.outputTokens)} out`,
                    p.kin,
                    p,
                  ),
                ),
            )
            .child(
              v_flex()
                .p(12)
                .gap(8)
                .border_1()
                .border_color(p.border)
                .bg(p.inset)
                .child(
                  div()
                    .text_size(11)
                    .font_semibold()
                    .text_color(p.muted)
                    .child('Orders by status'),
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
                          .py(6)
                          .gap(8)
                          .items_center()
                          .border_1()
                          .border_color(p.border)
                          .bg(p.panel)
                          .child(div().w(3).h(14).bg(tone.fg))
                          .child(
                            div()
                              .text_size(11)
                              .text_color(p.muted)
                              .child(status),
                          )
                          .child(
                            div()
                              .text_size(12)
                              .font_semibold()
                              .text_color(p.ink)
                              .child(String(byStatus[status] ?? 0)),
                          );
                      }),
                    ),
                ),
            )
            .when(byLine.length > 0, (inner) =>
              inner.child(renderByLineTable(session.id, byLine, p)),
            )
            .when(byRunnerModel.length > 0, (inner) =>
              inner.child(
                renderByRunnerModelTable(session.id, byRunnerModel, p),
              ),
            )
            .when(topOrders.length > 0, (inner) =>
              inner.child(renderTopOrdersTable(session.id, topOrders, p)),
            ),
        ),
    );
};

export const renderStats = (
  facade: DashboardFacade,
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const machines = facade.allMachines();
  const local = machines.filter((session) => session.kind === 'local');
  const vps = machines.filter((session) => session.kind === 'vps');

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

  return v_flex()
    .flex_1()
    .min_h(0)
    .px(20)
    .py(16)
    .gap(16)
    .overflow_y_scroll()
    .child(rangeBar)
    .child(
      v_flex()
        .id('stats-section-local')
        .gap(8)
        .child(
          div().text_size(11).font_semibold().text_color(p.dim).child('LOCAL'),
        )
        .when(local.length === 0, (el) =>
          el.child(
            div()
              .px(12)
              .py(10)
              .border_1()
              .border_color(p.border)
              .bg(p.panel)
              .text_size(11.5)
              .text_color(p.dim)
              .child('Local machine not connected.'),
          ),
        )
        .children(local.map((session) => renderMachineStatsCard(session, p))),
    )
    .child(
      v_flex()
        .id('stats-section-vps')
        .gap(8)
        .child(
          div()
            .text_size(11)
            .font_semibold()
            .text_color(p.dim)
            .child(`VPS (${vps.length})`),
        )
        .when(vps.length === 0, (el) =>
          el.child(
            div()
              .px(12)
              .py(10)
              .border_1()
              .border_color(p.border)
              .bg(p.panel)
              .text_size(11.5)
              .text_color(p.dim)
              .child('No VPS machines configured.'),
          ),
        )
        .children(vps.map((session) => renderMachineStatsCard(session, p))),
    );
};
