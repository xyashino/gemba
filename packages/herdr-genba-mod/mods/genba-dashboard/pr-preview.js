import { div, image } from 'gpui-kit';
import { h_flex, v_flex } from 'gpui-base';

export const MERGE_METHODS = ['squash', 'rebase', 'merge'];

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;
const SAFE_URL_RE = /^https?:\/\//i;
const MAX_DIFF_LINES = 500;

const isImageFile = (file) => IMAGE_EXT_RE.test(file);

const evidencePathOf = (cwd, slug, file) =>
  `${cwd.replace(/\/+$/, '')}/.evidences/${slug}/${file.replace(/^\/+/, '')}`;

const mergeableBadge = (p, mergeable) => {
  switch (mergeable) {
    case 'mergeable':
      return { fg: p.hisui, bg: p.hisuiSoft, label: 'mergeable' };
    case 'conflicting':
      return { fg: p.shu, bg: p.shuSoft, label: 'conflicting' };
    default:
      return { fg: p.kin, bg: p.kinSoft, label: mergeable ?? 'unknown' };
  }
};

const checksBadge = (p, state) => {
  switch (state) {
    case 'passing':
      return { fg: p.hisui, bg: p.hisuiSoft, label: 'CI passing' };
    case 'failing':
      return { fg: p.shu, bg: p.shuSoft, label: 'CI failing' };
    case 'pending':
      return { fg: p.kin, bg: p.kinSoft, label: 'CI pending' };
    default:
      return { fg: p.dim, bg: p.inset, label: `CI ${state ?? 'unknown'}` };
  }
};

const prStateBadge = (p, state, isDraft) => {
  const base = isDraft ? `${state ?? 'open'} · draft` : (state ?? 'open');
  if (state === 'merged') {
    return { fg: p.hisui, bg: p.hisuiSoft, label: base };
  }
  if (state === 'closed') {
    return { fg: p.shu, bg: p.shuSoft, label: base };
  }
  return {
    fg: isDraft ? p.kin : p.aizome,
    bg: isDraft ? p.kinSoft : p.aizomeSoft,
    label: base,
  };
};

const diffLineColors = (p, line) => {
  if (line.startsWith('+') && !line.startsWith('+++')) {
    return { fg: p.hisui, bg: p.hisuiSoft };
  }
  if (line.startsWith('-') && !line.startsWith('---')) {
    return { fg: p.shu, bg: p.shuSoft };
  }
  if (line.startsWith('@@')) {
    return { fg: p.aizome, bg: p.aizomeSoft };
  }
  if (
    line.startsWith('diff --git') ||
    line.startsWith('+++') ||
    line.startsWith('---') ||
    line.startsWith('index ')
  ) {
    return { fg: p.kin, bg: p.inset };
  }
  return { fg: p.muted, bg: '#00000000' };
};

const badge = (text, tone) =>
  div()
    .px(7)
    .py(2)
    .rounded(3)
    .bg(tone.bg)
    .text_size(10.5)
    .font_medium()
    .text_color(tone.fg)
    .child(text);

const sectionCard = (p, title, right, body) =>
  v_flex()
    .w_full()
    .rounded(4)
    .border_1()
    .border_color(p.border)
    .bg(p.panel)
    .overflow_hidden()
    .child(
      h_flex()
        .px(12)
        .py(8)
        .gap(8)
        .items_center()
        .bg(p.inset)
        .border_b(1)
        .border_color(p.border)
        .child(
          div().text_size(11.5).font_semibold().text_color(p.ink).child(title),
        )
        .child(div().flex_1())
        .when(Boolean(right), (el) => el.child(right)),
    )
    .child(body);

const renderChecks = (checks, p) => {
  const tone = checksBadge(p, checks?.state);
  const failed = Array.isArray(checks?.failed) ? checks.failed : [];
  return sectionCard(
    p,
    'CI checks',
    badge(tone.label, tone),
    v_flex()
      .p(12)
      .gap(6)
      .when(Boolean(checks?.error), (el) =>
        el.child(
          div().text_size(11.5).text_color(p.shu).child(String(checks.error)),
        ),
      )
      .when(failed.length > 0, (el) =>
        el.child(
          h_flex()
            .gap(6)
            .flex_wrap()
            .children(
              failed.map((name) =>
                div()
                  .px(6)
                  .py(2)
                  .rounded(2)
                  .bg(p.shuSoft)
                  .border_1()
                  .border_color(p.shuBorder)
                  .text_size(11)
                  .text_color(p.shu)
                  .child(name),
              ),
            ),
        ),
      )
      .when(!checks?.error && failed.length === 0, (el) =>
        el.child(
          div()
            .text_size(11.5)
            .text_color(p.muted)
            .child(
              checks?.state === 'passing'
                ? 'All reported checks passed.'
                : checks?.state === 'pending'
                  ? 'Checks are still running.'
                  : 'No check details reported.',
            ),
        ),
      ),
  );
};

const renderFiles = (pr, p) => {
  const files = Array.isArray(pr?.files) ? pr.files : [];
  const summary = `${files.length} changed · +${pr?.additions ?? 0} / -${pr?.deletions ?? 0}`;
  return sectionCard(
    p,
    'Changed files',
    div().text_size(11).text_color(p.muted).child(summary),
    v_flex()
      .max_h(180)
      .overflow_y_scroll()
      .when(files.length === 0, (el) =>
        el.child(
          div()
            .p(12)
            .text_size(11.5)
            .text_color(p.dim)
            .child('No changed files reported.'),
        ),
      )
      .children(
        files.map((file, idx) =>
          h_flex()
            .px(12)
            .py(5)
            .gap(10)
            .items_center()
            .when(idx > 0, (el) => el.border_t(1).border_color(p.border))
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(11.5)
                .text_color(p.ink)
                .child(file.path),
            )
            .child(
              div()
                .flex_none()
                .text_size(11)
                .text_color(p.hisui)
                .child(`+${file.additions ?? 0}`),
            )
            .child(
              div()
                .flex_none()
                .text_size(11)
                .text_color(p.shu)
                .child(`-${file.deletions ?? 0}`),
            ),
        ),
      ),
  );
};

const renderEvidences = (files, slug, target, p) => {
  if (!Array.isArray(files) || files.length === 0) return null;
  const isRemote = Boolean(target.machine);
  const canShowImages = !isRemote && Boolean(target.cwd);
  return sectionCard(
    p,
    'Evidence',
    div()
      .text_size(11)
      .text_color(p.dim)
      .child(
        isRemote
          ? `${files.length} file(s) (remote: paths only)`
          : `${files.length} file(s)`,
      ),
    v_flex()
      .p(12)
      .gap(10)
      .children(
        files.map((file) => {
          const relPath = `.evidences/${slug}/${file}`;
          const showImage = canShowImages && isImageFile(file);
          return v_flex()
            .gap(6)
            .p(8)
            .rounded(3)
            .border_1()
            .border_color(p.border)
            .bg(p.inset)
            .child(
              div()
                .text_size(11)
                .text_color(p.muted)
                .child(showImage ? file : relPath),
            )
            .when(showImage, (el) =>
              el.child(
                div()
                  .w_full()
                  .max_h(260)
                  .overflow_hidden()
                  .rounded(2)
                  .border_1()
                  .border_color(p.border)
                  .child(
                    image(evidencePathOf(target.cwd, slug, file))
                      .w_full()
                      .h(220),
                  ),
              ),
            );
        }),
      ),
  );
};

const renderDiff = (pr, p) => {
  const raw = typeof pr?.diff === 'string' ? pr.diff : '';
  const allLines = raw.length > 0 ? raw.split('\n') : [];
  const truncatedLocally = allLines.length > MAX_DIFF_LINES;
  const lines = truncatedLocally ? allLines.slice(0, MAX_DIFF_LINES) : allLines;
  const note = pr?.diffTruncated
    ? 'truncated by forge'
    : truncatedLocally
      ? `first ${MAX_DIFF_LINES} of ${allLines.length} lines`
      : `${allLines.length} lines`;
  return sectionCard(
    p,
    'Diff',
    div().text_size(11).text_color(p.dim).child(note),
    v_flex()
      .w_full()
      .max_h(340)
      .overflow_y_scroll()
      .bg(p.inset)
      .when(lines.length === 0, (el) =>
        el.child(
          div()
            .p(12)
            .text_size(11.5)
            .text_color(p.dim)
            .child('No diff available.'),
        ),
      )
      .children(
        lines.map((line) => {
          const colors = diffLineColors(p, line);
          return div()
            .w_full()
            .px(10)
            .py(1)
            .bg(colors.bg)
            .text_size(11)
            .text_color(colors.fg)
            .child(line.length > 0 ? line : ' ');
        }),
      ),
  );
};

export const isSafeHttpUrl = (url) =>
  typeof url === 'string' && SAFE_URL_RE.test(url);

export const renderPrPreview = (view, p) => {
  const preview = view.prPreview;
  if (!preview) return null;
  const data = preview.data;
  const pr = data?.pr ?? null;
  const prUrl = pr?.url ?? preview.prUrl ?? null;
  const canOpenUrl = isSafeHttpUrl(prUrl);
  const canMerge =
    Boolean(pr) &&
    preview.status === 'delivered' &&
    pr.state === 'open' &&
    !view.busy;
  const canRebase = Boolean(pr) && pr.state === 'open' && !view.busy;
  const target = view.target();
  const evidenceCard = data
    ? renderEvidences(data.evidenceFiles, preview.slug, target, p)
    : null;

  return v_flex()
    .id('pr-preview-overlay')
    .absolute()
    .top(0)
    .left(0)
    .size_full()
    .bg('#00000088')
    .p(24)
    .items_center()
    .justify_center()
    .on_click((_e, cx) => view.closePrPreview(cx))
    .on_key_down((e, cx) => {
      if (e.key === 'escape') {
        cx.stop_propagation();
        view.closePrPreview(cx);
      }
    })
    .when(Boolean(view.previewFocus), (el) => el.track_focus(view.previewFocus))
    .child(
      v_flex()
        .id('pr-preview-modal')
        .w_full()
        .h_full()
        .max_w(1040)
        .rounded(6)
        .border_1()
        .border_color(p.borderStrong)
        .bg(p.canvas)
        .overflow_hidden()
        .on_click((_e, cx) => cx.stop_propagation())
        .child(
          h_flex()
            .w_full()
            .flex_none()
            .px(16)
            .py(12)
            .gap(10)
            .items_center()
            .bg(p.header)
            .border_b(1)
            .border_color(p.border)
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(4)
                .child(
                  h_flex()
                    .gap(8)
                    .items_center()
                    .child(
                      div()
                        .text_size(14)
                        .font_semibold()
                        .text_color(p.ink)
                        .truncate()
                        .child(
                          pr
                            ? `#${pr.number} ${pr.title}`
                            : `PR preview: ${preview.slug}`,
                        ),
                    )
                    .when(Boolean(pr), (el) => {
                      const stateTone = prStateBadge(p, pr.state, pr.isDraft);
                      const mergeTone = mergeableBadge(p, pr.mergeable);
                      return el
                        .child(badge(stateTone.label, stateTone))
                        .child(badge(mergeTone.label, mergeTone));
                    }),
                )
                .child(
                  h_flex()
                    .gap(10)
                    .items_center()
                    .child(
                      div()
                        .text_size(11)
                        .text_color(p.muted)
                        .child(preview.slug),
                    )
                    .when(Boolean(pr), (el) =>
                      el.child(
                        div()
                          .text_size(11)
                          .text_color(p.dim)
                          .child(`${pr.headBranch} -> ${pr.baseBranch}`),
                      ),
                    ),
                ),
            )
            .when(canOpenUrl, (el) =>
              el.child(
                view.button('pr-open-url', 'Open URL', p, (_e, cx) =>
                  view.openPreviewUrl(prUrl, cx),
                ),
              ),
            )
            .child(
              view.button('pr-close', 'Close', p, (_e, cx) =>
                view.closePrPreview(cx),
              ),
            ),
        )
        .child(
          h_flex()
            .w_full()
            .flex_none()
            .px(16)
            .py(10)
            .gap(8)
            .items_center()
            .flex_wrap()
            .bg(p.rail)
            .border_b(1)
            .border_color(p.border)
            .child(div().text_size(11).text_color(p.dim).child('Method'))
            .children(
              MERGE_METHODS.map((method) =>
                view.button(
                  `pr-method-${method}`,
                  method,
                  p,
                  (_e, cx) => view.setPreviewMergeMethod(method, cx),
                  {
                    active: preview.mergeMethod === method,
                    disabled: !canMerge,
                  },
                ),
              ),
            )
            .child(
              view.button(
                'pr-merge',
                preview.confirmingMerge ? 'Confirm merge?' : 'Merge PR',
                p,
                (_e, cx) => view.triggerPreviewMerge(cx),
                {
                  active: preview.confirmingMerge,
                  danger: preview.confirmingMerge,
                  disabled: !canMerge,
                },
              ),
            )
            .when(preview.confirmingMerge, (el) =>
              el.child(
                view.button(
                  'pr-merge-cancel',
                  'Cancel',
                  p,
                  (_e, cx) => view.cancelPreviewMerge(cx),
                  { disabled: Boolean(view.busy) },
                ),
              ),
            )
            .child(
              view.button(
                'pr-rebase',
                'Rebase',
                p,
                (_e, cx) => view.triggerPreviewRebase(cx),
                { disabled: !canRebase },
              ),
            )
            .child(div().flex_1())
            .when(preview.status !== 'delivered', (el) =>
              el.child(
                div()
                  .text_size(11)
                  .text_color(p.dim)
                  .child(
                    `Status: ${preview.status} (merge requires delivered)`,
                  ),
              ),
            ),
        )
        .when(Boolean(preview.error), (el) =>
          el.child(
            h_flex()
              .mx(16)
              .mt(12)
              .p(10)
              .gap(8)
              .items_center()
              .rounded(3)
              .border_1()
              .border_color(p.shuBorder)
              .bg(p.panel)
              .child(
                div()
                  .flex_1()
                  .text_size(11.5)
                  .text_color(p.shu)
                  .child(preview.error),
              ),
          ),
        )
        .when(Boolean(preview.notice), (el) =>
          el.child(
            div()
              .mx(16)
              .mt(12)
              .p(10)
              .rounded(3)
              .border_1()
              .border_color(p.hisui)
              .bg(p.hisuiSoft)
              .text_size(11.5)
              .text_color(p.hisui)
              .child(preview.notice),
          ),
        )
        .child(
          v_flex()
            .flex_1()
            .min_h(0)
            .p(16)
            .gap(12)
            .overflow_y_scroll()
            .when(preview.loading && !data, (el) =>
              el.child(
                div()
                  .p(20)
                  .text_size(12)
                  .text_color(p.muted)
                  .child('Loading PR preview...'),
              ),
            )
            .when(Boolean(data), (el) =>
              el
                .child(renderChecks(data.checks, p))
                .child(renderFiles(pr, p))
                .when(Boolean(evidenceCard), (inner) =>
                  inner.child(evidenceCard),
                )
                .child(renderDiff(pr, p)),
            ),
        ),
    );
};
