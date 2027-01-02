import { div } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { run, spaces } from 'herdr';
import type { HerdrSpace } from 'herdr';
import type { Palette, Tone } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import {
  canStartFactory,
  connectionStatusLabel,
  isConnectionLive,
  isMachineGated,
} from '../domain/connection-fsm.ts';
import { formatCost, formatDuration } from '../domain/format.ts';
import type { MachineSession } from '../domain/models.ts';
import { visibleProjects } from '../domain/remote-url.ts';
import { badge, button, confirmButton, runAsync } from './primitives.ts';

const spaceForCell = (
  machine: string | null,
  cellId: string,
): HerdrSpace | undefined =>
  spaces().find(
    (s) =>
      (s.machine ?? null) === machine &&
      typeof s.name === 'string' &&
      (s.name === cellId || s.name.endsWith(`:${cellId}`)),
  );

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

const versionLabelOf = (version: string | null): string => {
  const trimmed = version?.trim();
  if (!trimmed) return 'version unknown';
  return trimmed.split(' ')[0] ?? trimmed;
};

const renderStatPill = (
  label: string,
  value: string,
  accent: string,
  p: Palette,
): ElementBuilder =>
  h_flex()
    .px(8)
    .py(4)
    .gap(6)
    .items_center()
    .border_1()
    .border_color(p.border)
    .bg(p.inset)
    .child(div().w(2).h(12).bg(accent))
    .child(div().text_size(10.5).text_color(p.dim).child(label))
    .child(
      div().text_size(11.5).font_semibold().text_color(p.ink).child(value),
    );

const renderMachineCard = (
  facade: DashboardFacade,
  session: MachineSession,
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const live = isConnectionLive(session.connection);
  const busy = Boolean(state.busy);
  const updateDisabled = busy || isMachineGated(session.connection);
  const degradedHint = degradedHintOf(session);
  const showRetry =
    session.connection.state === 'machine_offline' ||
    session.connection.state === 'needs_login' ||
    session.connection.state === 'error' ||
    session.connection.state === 'disconnected';
  const showStart = canStartFactory(session.connection);
  const runningCount = session.orders.filter(
    (order) => order.status === 'running',
  ).length;
  const queuedCount = session.orders.filter(
    (order) => order.status === 'queued',
  ).length;
  const blockedCount =
    session.orders.filter((order) => order.status === 'blocked').length +
    session.incidents.length;
  const totals = session.stats?.totals;
  const passedJobs = totals?.passedJobs ?? 0;
  const totalJobs = totals?.jobs ?? 0;
  const cellCount = session.desiredCells;
  const projects = visibleProjects(session.projects, session.orders);

  return v_flex()
    .id(`machine-card-${session.id}`)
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
            .id(`machine-name-${session.id}`)
            .text_size(13)
            .font_semibold()
            .text_color(p.ink)
            .child(session.label),
        )
        .child(
          div()
            .id(`machine-version-${session.id}`)
            .text_size(10.5)
            .text_color(p.dim)
            .child(versionLabelOf(session.version)),
        )
        .child(
          badge(
            connectionStatusLabel(session.connection),
            connectionTone(session, p),
          ),
        )
        .child(div().flex_1())
        .child(
          h_flex()
            .px(8)
            .py(3)
            .gap(6)
            .items_center()
            .border_1()
            .border_color(p.border)
            .bg(p.panel)
            .child(div().text_size(10.5).text_color(p.dim).child('Cells'))
            .child(
              button(
                `machine-scale-down-${session.id}`,
                '−',
                p,
                (_e, cx) => {
                  const next = Math.max(0, cellCount - 1);
                  runAsync(cx, (notify) =>
                    facade.scaleMachineCells(session.id, next, notify),
                  );
                },
                { disabled: !live || cellCount === 0 || busy },
              ),
            )
            .child(
              div()
                .id(`machine-cell-count-${session.id}`)
                .min_w(18)
                .text_size(12)
                .font_semibold()
                .text_color(p.ink)
                .child(String(cellCount)),
            )
            .child(
              button(
                `machine-scale-up-${session.id}`,
                '+',
                p,
                (_e, cx) =>
                  runAsync(cx, (notify) =>
                    facade.scaleMachineCells(session.id, cellCount + 1, notify),
                  ),
                { disabled: !live || busy },
              ),
            ),
        )
        .when(showRetry, (row) =>
          row.child(
            button(
              `machine-retry-${session.id}`,
              'Retry',
              p,
              (_e, cx) =>
                runAsync(cx, (notify) =>
                  facade.connectMachine(session.target, notify),
                ),
              { disabled: busy },
            ),
          ),
        )
        .child(
          confirmButton(
            facade,
            `machine-update-${session.id}`,
            `update-${session.id}`,
            'Update',
            'Confirm update?',
            p,
            (cx) =>
              runAsync(cx, (notify) =>
                facade.updateMachine(session.id, notify),
              ),
            { disabled: updateDisabled },
          ),
        )
        .when(live, (row) =>
          row.child(
            confirmButton(
              facade,
              `machine-stop-${session.id}`,
              `stop-${session.id}`,
              'Stop',
              'Confirm stop?',
              p,
              (cx) =>
                runAsync(cx, (notify) =>
                  facade.stopMachine(session.id, notify),
                ),
              { disabled: busy, danger: true },
            ),
          ),
        )
        .when(!live && showStart, (row) =>
          row.child(
            button(
              `machine-start-${session.id}`,
              'Start',
              p,
              (_e, cx) =>
                runAsync(cx, (notify) =>
                  facade.startMachine(session.id, notify),
                ),
              { disabled: busy, active: true },
            ),
          ),
        ),
    )
    .child(
      v_flex()
        .p(14)
        .gap(12)
        .when(Boolean(degradedHint), (el) =>
          el.child(
            div()
              .id(`machine-hint-${session.id}`)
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
              .text_size(11.5)
              .text_color(
                session.connection.state === 'no_daemon' ? p.kin : p.shu,
              )
              .child(degradedHint),
          ),
        )
        .child(
          h_flex()
            .gap(8)
            .flex_wrap()
            .items_center()
            .child(renderStatPill('Run', String(runningCount), p.aizome, p))
            .child(renderStatPill('Queue', String(queuedCount), p.kin, p))
            .child(renderStatPill('Block', String(blockedCount), p.shu, p))
            .child(
              renderStatPill(
                'Cost',
                formatCost(totals?.costUsd),
                p.kinMuted,
                p,
              ),
            )
            .child(
              renderStatPill(
                'Duration',
                formatDuration(totals?.durationMs),
                p.aizome,
                p,
              ),
            )
            .child(
              renderStatPill(
                'CI',
                totalJobs > 0 ? `${passedJobs}/${totalJobs} jobs` : '—',
                p.hisui,
                p,
              ),
            ),
        )
        .child(
          h_flex()
            .gap(16)
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(6)
                .child(
                  div()
                    .text_size(10.5)
                    .font_semibold()
                    .text_color(p.dim)
                    .child(`REPOS (${projects.length})`),
                )
                .when(projects.length === 0, (el) =>
                  el.child(
                    div()
                      .text_size(11.5)
                      .text_color(p.dim)
                      .child('No registered repos.'),
                  ),
                )
                .children(
                  projects.map((project) =>
                    h_flex()
                      .id(`machine-repo-${session.id}-${project.id}`)
                      .px(10)
                      .py(6)
                      .gap(8)
                      .items_center()
                      .border_1()
                      .border_color(p.border)
                      .bg(p.inset)
                      .child(
                        v_flex()
                          .flex_1()
                          .min_w(0)
                          .gap(2)
                          .child(
                            div()
                              .truncate()
                              .text_size(11.5)
                              .font_medium()
                              .text_color(p.ink)
                              .child(project.name),
                          )
                          .child(
                            div()
                              .truncate()
                              .text_size(10)
                              .text_color(p.dim)
                              .child(project.rootPath),
                          ),
                      )
                      .child(
                        div()
                          .text_size(10)
                          .text_color(p.muted)
                          .child(
                            `${project.adapter} · max ${project.maxCells}`,
                          ),
                      ),
                  ),
                ),
            )
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(6)
                .child(
                  div()
                    .text_size(10.5)
                    .font_semibold()
                    .text_color(p.dim)
                    .child(`CELLS (${session.cells.length})`),
                )
                .when(session.cells.length === 0, (el) =>
                  el.child(
                    div()
                      .text_size(11.5)
                      .text_color(p.dim)
                      .child('No open cells.'),
                  ),
                )
                .children(
                  session.cells.map((cell) => {
                    const space = spaceForCell(session.name, cell.cellId);
                    return h_flex()
                      .id(`machine-cell-${session.id}-${cell.cellId}`)
                      .px(10)
                      .py(6)
                      .gap(8)
                      .items_center()
                      .border_1()
                      .border_color(p.border)
                      .bg(p.inset)
                      .child(
                        div()
                          .size(6)
                          .bg(
                            cell.state === 'draining'
                              ? p.kin
                              : cell.state === 'idle'
                                ? p.hisui
                                : p.aizome,
                          ),
                      )
                      .child(
                        div()
                          .flex_1()
                          .truncate()
                          .text_size(11.5)
                          .font_medium()
                          .text_color(p.ink)
                          .child(cell.cellId),
                      )
                      .child(
                        div()
                          .text_size(10)
                          .text_color(p.dim)
                          .child(cell.state ?? 'unknown'),
                      )
                      .child(
                        button(
                          `open-cell-${session.id}-${cell.cellId}`,
                          'Open Cell',
                          p,
                          () => {
                            if (space) run('space.select', { id: space.id });
                          },
                          { disabled: !space },
                        ),
                      )
                      .child(
                        button(
                          `inspect-cell-${session.id}-${cell.cellId}`,
                          'Inspect',
                          p,
                          (_e, cx) => {
                            facade.selectTab('activity');
                            runAsync(cx, (notify) =>
                              facade.selectTarget(session.target, notify),
                            );
                          },
                          { disabled: busy },
                        ),
                      );
                  }),
                ),
            ),
        ),
    );
};

export const renderOverall = (
  facade: DashboardFacade,
  p: Palette,
): ElementBuilder => {
  const local = facade.localMachine();
  const vps = facade.vpsMachines();

  return v_flex()
    .flex_1()
    .min_h(0)
    .px(20)
    .py(16)
    .gap(18)
    .overflow_y_scroll()
    .child(
      v_flex()
        .id('overall-section-local')
        .gap(8)
        .child(
          div().text_size(11).font_semibold().text_color(p.dim).child('LOCAL'),
        )
        .when(Boolean(local), (el) =>
          el.child(renderMachineCard(facade, local!, p)),
        )
        .when(!local, (el) =>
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
        ),
    )
    .child(
      v_flex()
        .id('overall-section-vps')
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
        .children(vps.map((session) => renderMachineCard(facade, session, p))),
    );
};
