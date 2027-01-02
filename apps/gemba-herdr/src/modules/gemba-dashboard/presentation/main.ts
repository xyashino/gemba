import { View, div, image } from 'gpui-kit';
import type { ElementBuilder, FocusHandle, ViewContext } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import { checking, exec, props, spaces, theme, window } from 'herdr';
import type { SharedMachineEntry } from '../../../shared/domain/gemba-machine.ts';
import {
  createTargetExecutor,
  openExternalUrl,
} from '../../../shared/integration/herdr-exec.ts';
import type { ExecFn } from '../../../shared/integration/herdr-exec.ts';
import {
  DEFAULT_TIMEOUT_MS,
  FALLBACK_REFRESH_MS,
  REFRESH_MS,
  UPDATE_TIMEOUT_MS,
  VISIBILITY_PAUSE_MS,
} from '../configuration/constraints.ts';
import { paletteOf } from '../configuration/palette.ts';
import { createDashboardFacade } from '../core/facade.ts';
import type { DashboardFacade } from '../core/facade.ts';
import { createDashboardStore } from '../core/store.ts';
import { canStartFactory } from '../domain/connection-fsm.ts';
import {
  LOCAL_MACHINE_ID,
  machineIdOf,
  type DashboardTarget,
  type MachineId,
  type OrderItem,
} from '../domain/models.ts';
import { resolveLocalRepoCwd } from '../domain/targets.ts';
import { createGembaClient } from '../integration/gemba-client.ts';
import {
  listHcMachines,
  toSharedMachineEntries,
} from '../integration/hc-machines.ts';
import { createDashboardRepository } from '../integration/repository.ts';
import { renderActivity } from './activity-view.ts';
import { renderHeader } from './header.ts';
import { renderHistory } from './history-view.ts';
import { renderIncidents } from './incidents-view.ts';
import { renderOverall } from './overall-view.ts';
import { renderPrPreview } from './pr-preview-modal.ts';
import { button, runAsync } from './primitives.ts';
import { renderMachinePickerModal } from './queue/machine-picker-modal.ts';
import { renderQueue } from './queue-view.ts';
import { renderRail } from './rail.ts';
import { renderStats } from './stats-view.ts';
import { renderTabs } from './tabs.ts';

const resolveDefaultTarget = (): DashboardTarget => {
  const p = props() ?? {};
  const machine = typeof p.machine === 'string' && p.machine ? p.machine : null;
  let cwd = typeof p.cwd === 'string' && p.cwd ? p.cwd : null;
  if (!cwd) {
    const list = spaces().filter((s) => (s.machine ?? null) === machine);
    const gembaSpace = list.find((s) => (s.name ?? '').startsWith('genba:'));
    const fallback = gembaSpace ?? list[0];
    if (fallback?.folder) cwd = fallback.folder;
  }
  return { machine, cwd };
};

const resolvePoolTargets = (
  defaultTarget: DashboardTarget,
  machines: readonly SharedMachineEntry[],
): DashboardTarget[] => {
  const byId = new Map<MachineId, DashboardTarget>();
  byId.set(LOCAL_MACHINE_ID, {
    machine: null,
    cwd: defaultTarget.machine === null ? defaultTarget.cwd : null,
  });
  const defaultId = machineIdOf(defaultTarget.machine);
  if (!byId.has(defaultId)) {
    byId.set(defaultId, defaultTarget);
  }
  for (const machine of machines) {
    if (!machine.name) continue;
    const id = machineIdOf(machine.name);
    if (!byId.has(id)) {
      byId.set(id, { machine: machine.name, cwd: null });
    }
  }
  return [...byId.values()];
};

export default class GembaDashboard extends View {
  private readonly facade: DashboardFacade;
  private readonly localExec: ExecFn;
  private hcMachines: SharedMachineEntry[] = [];
  private previewFocus: FocusHandle | null = null;
  private lastRefreshAt = 0;
  private hiddenSinceAt: number | null = null;

  constructor() {
    super();
    const store = createDashboardStore();
    const resolveTarget = (): DashboardTarget =>
      store.state.selectedTarget ?? resolveDefaultTarget();
    const getMachines = () => this.hcMachines;
    const client = createGembaClient({ execLocal: exec, getMachines });
    const resolveLocalCwd = () =>
      resolveLocalRepoCwd(
        store.state.machines[LOCAL_MACHINE_ID]?.projects ?? [],
        spaces(),
        resolveDefaultTarget().cwd,
      );
    const localExec = createTargetExecutor(
      () => ({
        machine: null,
        cwd: resolveLocalCwd(),
      }),
      DEFAULT_TIMEOUT_MS,
    );
    this.localExec = localExec;
    const execTarget = createTargetExecutor(() => {
      const target = resolveTarget();
      if (target.machine === null) {
        return { machine: null, cwd: resolveLocalCwd() };
      }
      return target;
    }, DEFAULT_TIMEOUT_MS);
    const repo = createDashboardRepository(
      execTarget,
      openExternalUrl,
      client,
      localExec,
    );
    const runOnTarget = (
      target: DashboardTarget,
      args: readonly string[],
      timeout: number,
    ) => {
      const opts: { timeout: number; on?: string; cwd?: string } = { timeout };
      if (target.machine) opts.on = target.machine;
      if (target.cwd) opts.cwd = target.cwd;
      return exec('gc', args, opts);
    };
    const startServer = (target: DashboardTarget) =>
      runOnTarget(target, ['server', 'start'], DEFAULT_TIMEOUT_MS);
    const updateServer = (target: DashboardTarget) =>
      runOnTarget(target, ['update', '--json'], UPDATE_TIMEOUT_MS);
    this.facade = createDashboardFacade(store, repo, resolveTarget, {
      client,
      getMachines,
      startServer,
      updateServer,
    });
  }

  private async syncHcPool(notify: () => void): Promise<void> {
    const result = await listHcMachines(this.localExec);
    if (result.ok) {
      this.hcMachines = toSharedMachineEntries(result.machines);
    } else if (!this.facade.state.error) {
      this.facade.state.notice = `hc machine ls failed: ${result.error}`;
      this.facade.state.noticeUrl = null;
    }
    const poolTargets = resolvePoolTargets(
      this.facade.target(),
      this.hcMachines,
    );
    await this.facade.syncPool(poolTargets, notify);
  }

  init(_props: unknown, cx: ViewContext): void {
    if (checking()) return;
    this.lastRefreshAt = Date.now();
    runAsync(cx, (notify) => this.syncHcPool(notify));
    cx.timer.every(REFRESH_MS, (timerCx) => {
      const visible = window()?.visible !== false;
      if (!visible) {
        if (this.hiddenSinceAt === null) {
          this.hiddenSinceAt = Date.now();
        } else if (
          !this.facade.isPaused &&
          Date.now() - this.hiddenSinceAt >= VISIBILITY_PAUSE_MS
        ) {
          runAsync(timerCx, (notify) => this.facade.pause(notify));
        }
        return;
      }
      this.hiddenSinceAt = null;
      if (this.facade.isPaused) {
        this.lastRefreshAt = Date.now();
        runAsync(timerCx, (notify) => this.facade.resume(notify));
        return;
      }

      const { state } = this.facade;
      if (this.facade.isLoading || state.busy) return;
      if (
        state.connection.state === 'machine_offline' ||
        state.connection.state === 'needs_login' ||
        state.connection.state === 'no_daemon' ||
        state.connection.state === 'error'
      ) {
        return;
      }
      const dueByTimer = Date.now() - this.lastRefreshAt >= FALLBACK_REFRESH_MS;
      if (this.facade.pendingRefresh || dueByTimer) {
        this.lastRefreshAt = Date.now();
        const forceSnapshot = this.facade.pendingRefresh;
        runAsync(timerCx, async (notify) => {
          await this.facade.refresh(notify, { forceSnapshot });
          if (dueByTimer) {
            await this.syncHcPool(notify);
          }
        });
      }
    });
  }

  private openPrPreview(order: OrderItem, cx: ViewContext): void {
    if (!this.previewFocus && typeof cx.focus_handle === 'function') {
      this.previewFocus = cx.focus_handle();
    }
    this.previewFocus?.focus?.();
    runAsync(cx, (notify) => this.facade.openPrPreview(order, notify));
  }

  private renderConnectionBanner(): ElementBuilder | null {
    const p = paletteOf(theme());
    const { state } = this.facade;
    const conn = state.connection;

    if (conn.state === 'machine_offline') {
      return h_flex()
        .mx(20)
        .mt(12)
        .p(10)
        .gap(10)
        .items_center()
        .border_1()
        .border_b(2)
        .border_r(2)
        .border_color(p.shuBorder)
        .bg(p.panel)
        .child(div().w(3).h(18).bg(p.shu))
        .child(
          div()
            .flex_1()
            .text_size(11.5)
            .text_color(p.shu)
            .child(`Machine offline: ${conn.reason}`),
        )
        .child(
          button('conn-retry', 'Retry', p, (_e, cx) =>
            runAsync(cx, (notify) => this.facade.connect(notify)),
          ),
        );
    }

    if (conn.state === 'needs_login') {
      return h_flex()
        .mx(20)
        .mt(12)
        .p(10)
        .gap(10)
        .items_center()
        .border_1()
        .border_b(2)
        .border_r(2)
        .border_color(p.shuBorder)
        .bg(p.panel)
        .child(div().w(3).h(18).bg(p.shu))
        .child(
          div()
            .flex_1()
            .text_size(11.5)
            .text_color(p.shu)
            .child(`Login required. Run: ${conn.command}`),
        )
        .child(
          button('conn-retry', 'Retry', p, (_e, cx) =>
            runAsync(cx, (notify) => this.facade.connect(notify)),
          ),
        );
    }

    if (conn.state === 'no_daemon') {
      return h_flex()
        .mx(20)
        .mt(12)
        .p(10)
        .gap(10)
        .items_center()
        .border_1()
        .border_b(2)
        .border_r(2)
        .border_color(p.borderStrong)
        .bg(p.panel)
        .child(div().w(3).h(18).bg(p.kin))
        .child(
          div()
            .flex_1()
            .text_size(11.5)
            .text_color(p.ink)
            .child('No Factory daemon is running for this repo.'),
        )
        .child(
          button(
            'err-start',
            'Start Factory',
            p,
            (_e, cx) =>
              runAsync(cx, (notify) =>
                this.facade.act('Start', ['server', 'start'], notify),
              ),
            { active: true, disabled: Boolean(state.busy) },
          ),
        )
        .child(
          button('conn-retry', 'Retry', p, (_e, cx) =>
            runAsync(cx, (notify) => this.facade.connect(notify)),
          ),
        );
    }

    if (conn.state === 'reconnecting') {
      return h_flex()
        .mx(20)
        .mt(12)
        .p(10)
        .gap(10)
        .items_center()
        .border_1()
        .border_b(2)
        .border_r(2)
        .border_color(p.borderStrong)
        .bg(p.panel)
        .child(div().w(3).h(18).bg(p.kin))
        .child(
          div()
            .flex_1()
            .text_size(11.5)
            .text_color(p.kin)
            .child(`Reconnecting (attempt ${conn.attempt}): ${conn.reason}`),
        );
    }

    if (!state.error && conn.state !== 'error') {
      return null;
    }

    const message = state.error ?? (conn.state === 'error' ? conn.message : '');

    return h_flex()
      .mx(20)
      .mt(12)
      .p(10)
      .gap(10)
      .items_center()
      .border_1()
      .border_b(2)
      .border_r(2)
      .border_color(p.shuBorder)
      .bg(p.panel)
      .child(div().w(3).h(18).bg(p.shu))
      .child(div().flex_1().text_size(11.5).text_color(p.shu).child(message))
      .when(state.queue === null && canStartFactory(conn), (row) =>
        row.child(
          button(
            'err-start',
            'Start Factory',
            p,
            (_e, cx) =>
              runAsync(cx, (notify) =>
                this.facade.act('Start', ['server', 'start'], notify),
              ),
            { active: true, disabled: Boolean(state.busy) },
          ),
        ),
      )
      .child(
        button('err-retry', 'Retry', p, (_e, cx) =>
          runAsync(cx, (notify) => this.facade.connect(notify)),
        ),
      );
  }

  render(): ElementBuilder {
    const p = paletteOf(theme());
    const { state } = this.facade;
    const banner = this.renderConnectionBanner();
    const activeView =
      state.tab === 'overall'
        ? renderOverall(this.facade, p)
        : state.tab === 'queue'
          ? renderQueue(this.facade, p, (order, cx) =>
              this.openPrPreview(order, cx),
            )
          : state.tab === 'history'
            ? renderHistory(this.facade, p, (order, cx) =>
                this.openPrPreview(order, cx),
              )
            : state.tab === 'activity'
              ? renderActivity(this.facade, p)
              : state.tab === 'incidents'
                ? renderIncidents(this.facade, p)
                : renderStats(this.facade, p);

    return div()
      .relative()
      .size_full()
      .bg(p.canvas)
      .text_color(p.ink)
      .overflow_hidden()
      .child(image(p.backdrop).absolute().top(0).left(0).size_full())
      .child(
        h_flex()
          .relative()
          .size_full()
          .child(renderRail(state, p))
          .child(
            v_flex()
              .flex_1()
              .min_w(0)
              .h_full()
              .child(renderHeader(this.facade, p))
              .child(renderTabs(this.facade, p))
              .when(Boolean(banner), (el) => el.child(banner))
              .child(activeView),
          ),
      )
      .when(Boolean(state.prPreview), (el) =>
        el.child(renderPrPreview(this.facade, this.previewFocus, p)),
      )
      .when(Boolean(state.machinePicker), (el) => {
        const modal = renderMachinePickerModal(this.facade, p);
        return modal ? el.child(modal) : el;
      });
  }
}
