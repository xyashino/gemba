import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import {
  TITLE_LIMIT,
  composeBody,
  fitTitle,
  recordedTitleOf,
  titleFor,
} from './body.ts';
import type { Markers } from './body.ts';
import { issueUpdateWarnings } from './cli.ts';
import type {
  ForgeRef,
  ForgeResult,
  IssueLabel,
  UpsertIssueSpec,
} from './types.ts';

export type ExistingIssue = {
  number: number;
  url: string;
  title: string;
  body: string | null;
};

export type ExistingPrContent = {
  title: string;
  body: string | null;
};

export type UpsertIssueOps = {
  limit: number;
  markers: Markers;
  findIssue: (
    cwd: string,
    marker: string,
  ) => Promise<ExistingIssue | undefined>;
  ensureLabel: (cwd: string, label: IssueLabel) => Promise<void>;
  updateIssue: (
    cwd: string,
    issue: ExistingIssue,
    next: { title: string; body: string | null },
  ) => Promise<unknown>;
  createIssue: (
    cwd: string,
    next: { title: string; body: string | null; labels: readonly IssueLabel[] },
  ) => Promise<ForgeRef>;
};

export type PreparePrUpdateSpec = {
  existing: ExistingPrContent;
  body: string;
  title: string;
  titleLimit?: number;
  wipTitle?: RegExp;
  preserveTitle?: boolean;
  bare?: (title: string) => string;
  limit: number;
  markers: Markers;
};

export type PreparedPrUpdate = {
  title: string;
  body: string | null;
  warnings: string[];
};

export const checkCliAuth = async (
  process: ProcessPort,
  binary: string,
  host: string | undefined,
  cwd: string,
): Promise<boolean> => {
  const args = ['auth', 'status', ...(host ? ['--hostname', host] : [])];
  return (await process.run(binary, args, cwd)).exitCode === 0;
};

export const preparePrUpdate = ({
  existing,
  body,
  title,
  titleLimit = TITLE_LIMIT,
  wipTitle,
  preserveTitle = false,
  bare,
  limit,
  markers,
}: PreparePrUpdateSpec): PreparedPrUpdate => {
  const next = preserveTitle
    ? {
        title: bare ? bare(existing.title) : existing.title,
        record: recordedTitleOf(existing.body, markers),
      }
    : titleFor({
        existing: existing.title,
        wanted: fitTitle(title, titleLimit),
        recorded: recordedTitleOf(existing.body, markers),
        wipTitle,
        bare,
      });
  const composed = composeBody({
    existing: existing.body ?? '',
    body,
    title: next.record,
    limit,
    markers,
  });
  return {
    title: next.title,
    body: composed.body,
    warnings: composed.warnings,
  };
};

export const upsertRemoteIssue = async (
  { cwd, key, title, body, labels = [] }: UpsertIssueSpec,
  ops: UpsertIssueOps,
): Promise<ForgeResult> => {
  const marker = ops.markers.issueMarkerOf(key);
  const existing = await ops.findIssue(cwd, marker);
  const managed = `${body}\n\n${marker}`.trim();
  if (existing !== undefined) {
    const next = titleFor({
      existing: existing.title,
      wanted: fitTitle(title),
      recorded: recordedTitleOf(existing.body, ops.markers),
    });
    const composed = composeBody({
      existing: existing.body ?? '',
      body: managed,
      title: next.record,
      limit: ops.limit,
      markers: ops.markers,
    });
    const warnings = await issueUpdateWarnings(composed.warnings, () =>
      ops.updateIssue(cwd, existing, {
        title: next.title,
        body: composed.body,
      }),
    );
    return { url: existing.url, number: existing.number, warnings };
  }
  for (const label of labels) {
    await ops.ensureLabel(cwd, label);
  }
  const next = fitTitle(title);
  const composed = composeBody({
    existing: null,
    body: managed,
    title: next,
    limit: ops.limit,
    markers: ops.markers,
  });
  const created = await ops.createIssue(cwd, {
    title: next,
    body: composed.body,
    labels,
  });
  return { ...created, warnings: composed.warnings };
};
