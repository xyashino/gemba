import { div } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Palette } from '../../configuration/palette.ts';
import type { DashboardFacade } from '../../core/facade.ts';
import { machineEligibilityOf } from '../../domain/remote-url.ts';
import { button, runAsync } from '../primitives.ts';

const versionLabelOf = (version: string | null): string => {
  const trimmed = version?.trim();
  if (!trimmed) return 'version unknown';
  return trimmed.split(' ')[0] ?? trimmed;
};

export const renderMachinePickerModal = (
  facade: DashboardFacade,
  p: Palette,
): ElementBuilder | null => {
  const picker = facade.state.machinePicker;
  if (!picker) return null;
  const machines = facade.allMachines();
  const title =
    picker.request.kind === 'plan'
      ? `Move plan ${picker.request.planId} to Queue`
      : `Move #${picker.request.issue.issueNumber} to Queue`;
  const subtitle =
    picker.request.kind === 'plan'
      ? `${picker.request.issues.length} issue(s) — choose target machine`
      : picker.request.issue.slug;
  const busy = Boolean(facade.state.busy);
  const promoError = facade.state.promotionError;

  return div()
    .id('machine-picker-backdrop')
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
        .id('machine-picker-modal')
        .w(460)
        .border_1()
        .border_b(2)
        .border_r(2)
        .border_color(p.borderStrong)
        .bg(p.panel)
        .p(16)
        .gap(12)
        .child(
          h_flex()
            .w_full()
            .items_center()
            .gap(8)
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(2)
                .child(
                  div()
                    .text_size(13)
                    .font_semibold()
                    .text_color(p.ink)
                    .child(title),
                )
                .child(
                  div()
                    .truncate()
                    .text_size(11)
                    .text_color(p.muted)
                    .child(subtitle),
                ),
            )
            .child(
              button(
                'machine-picker-cancel',
                'Cancel',
                p,
                (_e, cx) => {
                  facade.closeMachinePicker();
                  cx.notify();
                },
                { disabled: busy },
              ),
            ),
        )
        .when(picker.loading, (el) =>
          el.child(
            div()
              .px(10)
              .py(8)
              .border_1()
              .border_color(p.border)
              .bg(p.inset)
              .text_size(11)
              .text_color(p.dim)
              .child('Checking local git remote and machine eligibility...'),
          ),
        )
        .when(!picker.loading && !picker.localRepoAvailable, (el) =>
          el.child(
            div()
              .id('machine-picker-local-hint')
              .px(10)
              .py(8)
              .border_1()
              .border_color(p.shuBorder)
              .bg(p.shuSoft)
              .text_size(11)
              .text_color(p.shu)
              .child(
                'Repo is not cloned locally. Local git lock and forge labeling require a local clone.',
              ),
          ),
        )
        .when(Boolean(promoError), (el) =>
          el.child(
            v_flex()
              .id('machine-picker-recovery')
              .p(10)
              .gap(8)
              .border_1()
              .border_color(p.shuBorder)
              .bg(p.shuSoft)
              .child(
                div()
                  .text_size(11)
                  .text_color(p.shu)
                  .child(promoError!.message),
              )
              .child(
                h_flex()
                  .gap(8)
                  .child(
                    button(
                      'machine-picker-retry',
                      'Retry',
                      p,
                      (_e, cx) =>
                        runAsync(cx, (notify) =>
                          facade.promoteToMachine(
                            promoError!.request,
                            promoError!.machineId,
                            notify,
                          ),
                        ),
                      { active: true, disabled: busy },
                    ),
                  )
                  .child(
                    button(
                      'machine-picker-unlock',
                      'Unlock',
                      p,
                      (_e, cx) =>
                        runAsync(cx, (notify) =>
                          facade.unlockFailedPromotion(notify),
                        ),
                      { danger: true, disabled: busy },
                    ),
                  ),
              ),
          ),
        )
        .when(!picker.loading, (el) =>
          el.child(
            v_flex()
              .gap(6)
              .children(
                machines.map((session) => {
                  const info = machineEligibilityOf(
                    session,
                    picker.localRemoteUrl,
                    picker.localRepoAvailable,
                  );
                  return h_flex()
                    .id(`machine-picker-row-${info.machineId}`)
                    .px(10)
                    .py(8)
                    .gap(8)
                    .items_center()
                    .border_1()
                    .border_color(info.eligible ? p.border : p.shuBorder)
                    .bg(info.eligible ? p.inset : p.panel)
                    .child(
                      v_flex()
                        .flex_1()
                        .min_w(0)
                        .gap(2)
                        .child(
                          h_flex()
                            .gap(6)
                            .items_center()
                            .child(
                              div()
                                .text_size(12)
                                .font_medium()
                                .text_color(info.eligible ? p.ink : p.dim)
                                .child(info.label),
                            )
                            .child(
                              div()
                                .text_size(10)
                                .text_color(p.dim)
                                .child(versionLabelOf(info.version)),
                            ),
                        )
                        .child(
                          div()
                            .text_size(10.5)
                            .text_color(info.eligible ? p.muted : p.shu)
                            .child(
                              info.eligible
                                ? `${info.runningCount} running · ${info.queuedCount} queued`
                                : `${info.reason ?? 'unavailable'} · ${info.runningCount} running · ${info.queuedCount} queued`,
                            ),
                        ),
                    )
                    .child(
                      button(
                        `machine-picker-move-${info.machineId}`,
                        'Move to Queue',
                        p,
                        (_e, cx) =>
                          runAsync(cx, (notify) =>
                            facade.promoteToMachine(
                              picker.request,
                              info.machineId,
                              notify,
                            ),
                          ),
                        {
                          active: info.eligible,
                          disabled: busy || !info.eligible,
                        },
                      ),
                    );
                }),
              ),
          ),
        ),
    );
};
