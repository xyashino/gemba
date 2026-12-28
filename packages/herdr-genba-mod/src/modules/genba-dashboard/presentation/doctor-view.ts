import { div } from 'gpui-kit';
import type { ElementBuilder } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';
import type { Palette, Tone } from '../configuration/palette.ts';
import type { DashboardFacade } from '../core/facade.ts';
import type { DoctorCheck, DoctorCheckLevel } from '../domain/models.ts';
import { badge, button, runAsync, sectionCard } from './primitives.ts';

const LEVEL_GROUPS: readonly { level: DoctorCheckLevel; title: string }[] = [
  { level: 'fail', title: 'Failing' },
  { level: 'warn', title: 'Warnings' },
  { level: 'ok', title: 'Passing' },
];

const doctorTone = (p: Palette, level: DoctorCheckLevel): Tone => {
  switch (level) {
    case 'ok':
      return { fg: p.hisui, bg: p.hisuiSoft };
    case 'warn':
      return { fg: p.kin, bg: p.kinSoft };
    case 'fail':
      return { fg: p.shu, bg: p.shuSoft };
  }
};

const doctorBadgeLabel = (level: DoctorCheckLevel): string =>
  level === 'ok' ? 'pass' : level;

const renderSummaryChip = (
  label: string,
  count: number,
  tone: Tone,
  p: Palette,
): ElementBuilder =>
  h_flex()
    .px(10)
    .py(5)
    .gap(6)
    .items_center()
    .rounded(3)
    .border_1()
    .border_color(p.border)
    .bg(tone.bg)
    .child(
      div()
        .text_size(12.5)
        .font_semibold()
        .text_color(tone.fg)
        .child(String(count)),
    )
    .child(div().text_size(11).text_color(p.muted).child(label));

const renderCheckRow = (
  check: DoctorCheck,
  p: Palette,
  isLast: boolean,
): ElementBuilder => {
  const tone = doctorTone(p, check.level);
  return h_flex()
    .px(12)
    .py(9)
    .gap(10)
    .items_center()
    .when(!isLast, (el) => el.border_b(1).border_color(p.border))
    .child(badge(doctorBadgeLabel(check.level), tone))
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(2)
        .child(
          div().text_size(12).font_medium().text_color(p.ink).child(check.name),
        )
        .child(div().text_size(11.5).text_color(p.muted).child(check.detail)),
    );
};

export const renderDoctor = (
  facade: DashboardFacade,
  p: Palette,
): ElementBuilder => {
  const { state } = facade;
  const report = state.doctor;
  const runButton = button(
    'doctor-rerun',
    state.loadingDoctor
      ? 'Running...'
      : report
        ? 'Re-run doctor'
        : 'Run Doctor',
    p,
    (_e, cx) => runAsync(cx, (notify) => facade.refreshDoctor(notify)),
    { active: !report, disabled: state.loadingDoctor },
  );

  const header = h_flex()
    .gap(10)
    .items_center()
    .flex_wrap()
    .when(Boolean(report), (el) =>
      el
        .child(
          renderSummaryChip(
            'pass',
            report?.okCount ?? 0,
            doctorTone(p, 'ok'),
            p,
          ),
        )
        .child(
          renderSummaryChip(
            'warn',
            report?.warnCount ?? 0,
            doctorTone(p, 'warn'),
            p,
          ),
        )
        .child(
          renderSummaryChip(
            'fail',
            report?.failCount ?? 0,
            doctorTone(p, 'fail'),
            p,
          ),
        ),
    )
    .child(div().flex_1())
    .child(runButton);

  if (!report) {
    return v_flex()
      .flex_1()
      .min_h(0)
      .px(20)
      .py(16)
      .gap(12)
      .child(header)
      .child(
        div()
          .p(24)
          .rounded(4)
          .border_1()
          .border_color(p.border)
          .bg(p.panel)
          .text_size(12.5)
          .text_color(p.dim)
          .child(
            state.loadingDoctor
              ? 'Running genba doctor --json...'
              : 'Click Run Doctor to inspect repo, runners, forge login, daemon, and memory health.',
          ),
      );
  }

  const groups = LEVEL_GROUPS.map((group) => ({
    ...group,
    items: report.checks.filter((check) => check.level === group.level),
  })).filter((group) => group.items.length > 0);

  return v_flex()
    .flex_1()
    .min_h(0)
    .px(20)
    .py(16)
    .gap(12)
    .overflow_y_scroll()
    .child(header)
    .children(
      groups.map((group) =>
        sectionCard(
          p,
          `${group.title} (${group.items.length})`,
          null,
          v_flex().children(
            group.items.map((check, index) =>
              renderCheckRow(check, p, index === group.items.length - 1),
            ),
          ),
        ),
      ),
    );
};
