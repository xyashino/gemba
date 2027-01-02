import { join } from 'node:path';
import type { JobOutcome } from '@repo/contracts/jobs.contract';
import { blocksBody } from '../domain/description.ts';
import type { Body } from '../domain/description.ts';
import { outgoingFindings } from '../domain/outgoing.ts';
import type { OutgoingText } from '../domain/outgoing.ts';
import {
  BODY_LIMITS,
  deliverySections,
  escalationSections,
  prTitleOf,
  runRecordComments,
  scrubLocalPaths,
} from '../domain/pr-body.ts';
import type {
  AgentRunRow,
  CompletedStation,
  PromptEntry,
  StationRow,
} from '../domain/pr-body.ts';
import { templateProblemsOf } from '../domain/pr-template.ts';
import type { ForgeResult } from '../ports/forge.port.ts';
import {
  orderLockRefOf,
  planFromLabels,
  planLockRefOf,
  statusLabelFromLabels,
  statusTransitionOf,
} from '@repo/line/claim-labels';
import type { IssueStatusPhase } from '@repo/line/claim-labels';
import { isOnceCellId } from '@repo/line/cells';
import { decisionsDirOf, PR_TEMPLATE_PATH } from '@repo/line/runtime-paths';
import { describeFindings, redactSecrets } from '@repo/line/secrets';
import { isSideStation } from '@repo/line/stations';
import type { JobContext, Workspace } from './context.ts';
import { deliversOf, readIfPresent, stationDirOf, tailOf } from './context.ts';
import {
  auditOf,
  changesOf,
  completedOf,
  decisionsOf,
  pushBranch,
  sourceOf,
  templateOf,
  textsOf,
} from './deliver-facts.ts';
import { PROMPT_FILE } from './station-operator.ts';
import type { StationRun } from './station-operator.ts';
import { runMemoryAutoUpdate } from './station-memory.ts';
import { ensureWorktree, removeWorktree } from './worktree.ts';

const ANDON_TITLE_PREFIX = 'genba andon:';
const FAILURE_LOG_FILES = ['gate.log', 'step.log'];

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const withClosingIssue = (
  body: Body,
  issueNumber: number | null | undefined,
): Body => {
  if (issueNumber === null || issueNumber === undefined) return body;
  const line = `\n\nCloses #${issueNumber}`;
  return {
    full: `${body.full}${line}`,
    fit: (budget) => `${body.fit(Math.max(0, budget - line.length))}${line}`,
  };
};

const isRebaseOrder = (job: JobContext): boolean =>
  job.assignment.order.line === 'rebase' ||
  job.assignment.order.slug.startsWith('rebase-pr-');

const readFailureLog = async (
  job: JobContext,
  workspace: Workspace,
  stationId: string | null,
): Promise<string> => {
  if (stationId === null) return '';
  try {
    const logs = await Promise.all(
      FAILURE_LOG_FILES.map((file) =>
        readIfPresent(job.fs, join(stationDirOf(workspace, stationId), file)),
      ),
    );
    return logs.filter(Boolean).join('\n');
  } catch {
    return '';
  }
};

const scrubStations = (
  stations: readonly StationRow[],
  scrub: (text: string) => string,
): StationRow[] =>
  stations.map((row) => ({
    stationId: scrub(row.stationId),
    status: scrub(row.status),
    attemptsUsed: row.attemptsUsed,
  }));

const scrubAgentRuns = (
  runs: readonly AgentRunRow[],
  scrub: (text: string) => string,
): AgentRunRow[] =>
  runs.map((run) => ({
    ...run,
    stationId: scrub(run.stationId),
    status: scrub(run.status),
    runner: run.runner === null ? null : scrub(run.runner),
    model: run.model === null ? null : scrub(run.model),
    session:
      run.session === null
        ? null
        : {
            ...run.session,
            id: scrub(run.session.id),
            ...(run.session.url === undefined
              ? {}
              : { url: scrub(run.session.url) }),
            ...(run.session.command === undefined
              ? {}
              : { command: scrub(run.session.command) }),
          },
  }));

const readPrompts = async (
  job: JobContext,
  workspace: Workspace,
  stations: readonly StationRow[],
): Promise<PromptEntry[]> => {
  const entries = await Promise.all(
    stations.map(async ({ stationId }) => {
      try {
        const text = await readIfPresent(
          job.fs,
          join(stationDirOf(workspace, stationId), PROMPT_FILE),
        );
        if (text === undefined || text.trim() === '') return null;
        return { stationId, text };
      } catch {
        return null;
      }
    }),
  );
  return entries.filter((entry): entry is PromptEntry => entry !== null);
};

const postRunRecordComments = async (
  job: JobContext,
  workspace: Workspace,
  input: {
    issueNumber: number;
    prNumber?: number;
    prUrl?: string;
    stations: readonly StationRow[];
    agentRuns: readonly AgentRunRow[];
    report: string;
    audit: { commit: string; output: string | null } | null;
  },
): Promise<string[]> => {
  try {
    const rawPrompts = await readPrompts(job, workspace, input.stations);
    const scrub = (text: string): string =>
      redactSecrets(scrubLocalPaths(text, job.repoRoot));
    const limit =
      job.manifest.git.provider === 'gitlab'
        ? BODY_LIMITS.gitlab
        : BODY_LIMITS.github;
    const comments = runRecordComments(
      {
        lineName: scrub(job.line.name),
        prNumber: input.prNumber ?? null,
        prUrl: input.prUrl ?? null,
        stations: scrubStations(input.stations, scrub),
        agentRuns: scrubAgentRuns(input.agentRuns, scrub),
        prompts: rawPrompts.map((prompt) => ({
          stationId: scrub(prompt.stationId),
          text: scrub(prompt.text),
        })),
        report: scrub(input.report),
        audit:
          input.audit === null
            ? null
            : {
                commit: input.audit.commit,
                output:
                  input.audit.output === null
                    ? null
                    : scrub(input.audit.output),
              },
      },
      limit,
    );
    const scanTexts: OutgoingText[] = [
      ...rawPrompts.map((prompt) => ({
        location: `prompt ${prompt.stationId}`,
        text: prompt.text,
      })),
      ...comments.map((text, index) => ({
        location:
          comments.length === 1
            ? 'run record comment'
            : `run record comment ${index + 1}`,
        text,
      })),
    ];
    const findings = outgoingFindings([], scanTexts);
    if (findings.length > 0) {
      const warning = `run record comment skipped: secret found: ${describeFindings(findings)}`;
      await job.note('comment warning', warning).catch(() => undefined);
      return [warning];
    }
    const forge = job.forgeOf(job.manifest);
    for (const comment of comments) {
      await forge.commentIssue(job.repoRoot, input.issueNumber, comment);
    }
    return [];
  } catch (error) {
    const warning = `run record comment failed: ${messageOf(error)}`;
    await job.note('comment warning', warning).catch(() => undefined);
    return [warning];
  }
};

const releaseDeliveryLock = async (
  job: Pick<
    JobContext,
    | 'assignment'
    | 'manifest'
    | 'deliver'
    | 'forgeOf'
    | 'git'
    | 'repoRoot'
    | 'note'
  >,
): Promise<string[]> => {
  const { issueNumber, planId } = job.assignment.order;
  if (!deliversOf(job) || issueNumber === null || issueNumber === undefined) {
    return [];
  }
  try {
    if (planId === null) {
      await job.git.releaseRemoteLock(
        job.repoRoot,
        orderLockRefOf(issueNumber),
      );
      return [];
    }
    const openIssues = await job
      .forgeOf(job.manifest)
      .listIssues(job.repoRoot, {
        label: job.manifest.orders.label,
        state: 'open',
      });
    const remaining = openIssues.some(
      (issue) =>
        issue.number !== issueNumber &&
        planFromLabels(issue.labels) === planId &&
        statusLabelFromLabels(issue.labels) !== 'delivered',
    );
    if (!remaining) {
      await job.git.releaseRemoteLock(job.repoRoot, planLockRefOf(planId));
    }
    return [];
  } catch (error) {
    const warning = `lock release failed: ${messageOf(error)}`;
    await job.note('lock warning', warning).catch(() => undefined);
    return [warning];
  }
};

export const syncIssueStatusLabels = async (
  job: Pick<
    JobContext,
    'assignment' | 'manifest' | 'deliver' | 'forgeOf' | 'repoRoot' | 'note'
  >,
  phase: IssueStatusPhase,
): Promise<string[]> => {
  const issueNumber = job.assignment.order.issueNumber;
  if (
    !deliversOf(job) ||
    !job.manifest.orders.syncStatusLabels ||
    issueNumber === null ||
    issueNumber === undefined
  ) {
    return [];
  }
  const { add, remove } = statusTransitionOf(phase);
  try {
    return await job.forgeOf(job.manifest).setIssueLabels({
      cwd: job.repoRoot,
      issueNumber,
      add,
      remove,
    });
  } catch (error) {
    const warning = `issue label sync failed: ${messageOf(error)}`;
    await job.note('label warning', warning).catch(() => undefined);
    return [warning];
  }
};

export const stationRowsOf = (
  job: Pick<JobContext, 'assignment'>,
): StationRow[] =>
  job.assignment.steps
    .filter(
      (step) =>
        step.attemptsUsed > 0 &&
        !isSideStation(step.stationId) &&
        step.stationId !== job.assignment.job.stationId,
    )
    .map(({ stationId, status, attemptsUsed }) => ({
      stationId,
      status,
      attemptsUsed,
    }));

export const agentRunsOf = (
  job: Pick<JobContext, 'assignment'>,
): AgentRunRow[] =>
  job.assignment.jobs
    .filter(
      (entry) =>
        entry.stationId !== job.assignment.job.stationId &&
        entry.runner !== null,
    )
    .map(
      ({
        stationId,
        attempt,
        status,
        runner,
        model,
        durationMs,
        session,
        costUsd,
        usage,
      }) => ({
        stationId,
        attempt,
        status,
        runner,
        model,
        durationMs,
        session,
        costUsd,
        usage,
      }),
    );

export const runDeliverStation = async (
  job: JobContext,
  workspace: Workspace,
): Promise<StationRun> => {
  const { order, steps } = job.assignment;
  if (
    (await job.git.commitCountSince(workspace.path, workspace.baseSha)) === 0
  ) {
    return {
      outcome: { kind: 'failed', feedback: 'there is no commit to deliver' },
    };
  }
  if (job.line.deliver.requireAdr) {
    const decisionsDir = decisionsDirOf(job.manifest.memory.dir);
    const added = await job.git.addedPaths(
      workspace.path,
      workspace.baseSha,
      decisionsDir,
    );
    if (added.length !== 1) {
      return {
        outcome: {
          kind: 'failed',
          feedback: `requireAdr needs exactly one new ${decisionsDir}/ entry, found ${added.length}`,
        },
      };
    }
  }
  const template = await templateOf(job);
  const problems = templateProblemsOf(template);
  if (problems.length > 0) {
    return {
      outcome: {
        kind: 'env_error',
        detail: `PR template ${PR_TEMPLATE_PATH} is invalid, nothing pushed: ${problems.join('; ')}`,
      },
    };
  }
  const commitText =
    job.line.deliver.commit === undefined
      ? ''
      : await sourceOf(job, workspace, job.line.deliver.commit);
  const title = prTitleOf(commitText, order.title);
  const evidence = steps.flatMap((step) => step.evidence ?? []);
  const report = await sourceOf(job, workspace, job.line.deliver.report);
  const audit = await auditOf(job, workspace, evidence);
  const stations = stationRowsOf(job);
  const agentRuns = agentRunsOf(job);
  const hasLinkedIssue =
    order.issueNumber !== null && order.issueNumber !== undefined;
  const body = withClosingIssue(
    deliverySections(
      {
        title: order.title,
        objective: order.body,
        changes: changesOf(commitText),
        decisions: await decisionsOf(job, workspace),
        report,
        checks: evidence
          .filter((entry) => entry.kind === 'check')
          .map(({ name, commit }) => ({ command: name, commit })),
        audit,
        stations,
        agentRuns,
        compact: hasLinkedIssue,
      },
      template,
    ),
    order.issueNumber,
  );
  const texts: OutgoingText[] = [
    { location: 'PR title', text: title },
    { location: 'PR body', text: body.full },
    // The raw template and report are scanned too: a secret in text the template drops never reaches the body.
    { location: 'PR template', text: template },
    { location: 'Builder report', text: report },
  ];
  const findings = outgoingFindings(
    await job.git.commitsSince(workspace.path, workspace.baseSha),
    texts,
  );
  if (findings.length > 0) {
    return {
      outcome: {
        kind: 'env_error',
        detail: `secret found, nothing pushed: ${describeFindings(findings)}`,
      },
    };
  }
  let memoryWarning: string | undefined;
  let published: ForgeResult | undefined;
  const labelWarnings: string[] = [];
  if (deliversOf(job)) {
    const updatesMemory =
      job.line.deliver.to === 'new-pr' && !job.skipMemoryAutoUpdate;
    const publishesPr = job.line.deliver.to === 'new-pr';
    const beforeMemorySha = updatesMemory
      ? await job.git.headSha(workspace.path)
      : undefined;
    let hasMemoryCommit = false;
    const rollbackMemory = async (): Promise<void> => {
      if (beforeMemorySha === undefined || !hasMemoryCommit) return;
      await job.git.resetHard(workspace.path, beforeMemorySha);
      await job.git.discardChanges(workspace.path);
    };
    if (updatesMemory && beforeMemorySha !== undefined) {
      memoryWarning = await runMemoryAutoUpdate(job, workspace);
      const memoryCommits = await job.git.commitsSince(
        workspace.path,
        beforeMemorySha,
      );
      hasMemoryCommit = memoryCommits.length > 0;
      if (hasMemoryCommit) {
        const memoryFindings = outgoingFindings(memoryCommits, []);
        if (memoryFindings.length > 0) {
          await rollbackMemory();
          return {
            outcome: {
              kind: 'env_error',
              detail: `secret found, nothing pushed: ${describeFindings(memoryFindings)}`,
            },
          };
        }
      }
    }
    try {
      await job.note('push', workspace.branch);
      await pushBranch(job, workspace);
      if (publishesPr) {
        published = await job.forgeOf(job.manifest).publishPr({
          cwd: workspace.path,
          branch: workspace.branch,
          baseBranch: workspace.baseBranch,
          title,
          body,
          draft: false,
        });
      }
    } catch (error) {
      await rollbackMemory();
      throw error;
    }
    if (hasLinkedIssue) {
      labelWarnings.push(
        ...(await postRunRecordComments(job, workspace, {
          issueNumber: order.issueNumber!,
          prNumber: published?.number,
          prUrl: published?.url,
          stations,
          agentRuns,
          report,
          audit,
        })),
      );
    }
    labelWarnings.push(...(await syncIssueStatusLabels(job, 'delivered')));
    labelWarnings.push(...(await releaseDeliveryLock(job)));
  }
  // The branch is pushed, so a leftover directory must not fail the delivery.
  await removeWorktree(job, workspace).catch(() => undefined);
  const warnings = [
    ...(memoryWarning ? [memoryWarning] : []),
    ...(published?.warnings ?? []),
    ...labelWarnings,
  ];
  const warning = warnings.join('; ');
  return {
    outcome: {
      kind: 'passed',
      prUrl: published?.url,
      prNumber: published?.number,
      ...(warning ? { warning } : {}),
    },
    handoff: { report, commit: commitText },
  };
};

/** Forge failures never fail the escalation; a secret in anything outgoing stops the push, the PR and the issue. */
export const runEscalation = async (job: JobContext): Promise<StationRun> => {
  const { order, incident, steps } = job.assignment;
  const forge = job.forgeOf(job.manifest);
  const warnings: string[] = [];
  const scrub = (text: string): string => scrubLocalPaths(text, job.repoRoot);
  // Named from the assignment, so a broken worktree still lists the finished stations.
  const passed = steps
    .filter(
      (step) => step.status === 'passed' && !isSideStation(step.stationId),
    )
    .map((step) => step.stationId);
  const facts = {
    slug: order.slug,
    title: order.title,
    objective: scrub(order.body),
    reason: incident?.reason ?? null,
    stationId: incident?.stationId ?? null,
    summary: scrub(incident?.summary ?? ''),
    diagnosis: incident?.diagnosis ? scrub(incident.diagnosis) : null,
    incidentId: incident?.id ?? null,
    resumable: !isOnceCellId(job.cellId),
    stations: scrubStations(stationRowsOf(job), scrub),
    agentRuns: scrubAgentRuns(agentRunsOf(job), scrub),
  };
  let completed: CompletedStation[] = passed.map((stationId) => ({
    stationId,
    subject: null,
    changes: '',
  }));
  let rawFailureLog = '';
  let rawLastReport = '';
  let failureLog: string | null = null;
  let lastReport: string | null = null;
  const rebase = isRebaseOrder(job);
  const title = rebase ? order.title : `chore(genba): WIP ${order.title}`;
  const issueTitle = `${ANDON_TITLE_PREFIX} ${order.title}`;
  const stop = (warning: string): StationRun => ({
    outcome: {
      kind: 'escalated',
      issueUrl: null,
      draftPrUrl: null,
      warning,
    },
  });
  let draftPrUrl: string | null = null;
  try {
    const workspace = await ensureWorktree(job);
    const message = `chore(genba): work in progress on ${order.slug}\n\n- Checkpoint of unfinished work`;
    if (!(await job.git.isClean(workspace.path))) {
      await job.git.commitAll(workspace.path, message);
    }
    // A pull request needs at least one commit.
    if (
      (await job.git.commitCountSince(workspace.path, workspace.baseSha)) === 0
    ) {
      await job.git.commitAll(workspace.path, message, { allowEmpty: true });
    }
    const commits = await job.git.commitsSince(
      workspace.path,
      workspace.baseSha,
    );
    completed = (await completedOf(job, workspace, passed, commits)).map(
      (station) => ({
        stationId: station.stationId,
        subject: station.subject === null ? null : scrub(station.subject),
        changes: scrub(station.changes),
      }),
    );
    rawFailureLog = await readFailureLog(
      job,
      workspace,
      incident?.stationId ?? null,
    );
    rawLastReport = await sourceOf(
      job,
      workspace,
      job.line.deliver.report,
    ).catch(() => '');
    failureLog =
      rawFailureLog.trim() === '' ? null : scrub(tailOf(rawFailureLog));
    lastReport =
      rawLastReport.trim() === '' ? null : scrub(tailOf(rawLastReport));
    const sections = escalationSections({
      ...facts,
      completed,
      draftPrUrl,
      failureLog,
      lastReport,
      includeWorkOrder: true,
    });
    const findings = outgoingFindings(commits, [
      { location: 'PR title', text: title },
      { location: 'PR body', text: textsOf(sections) },
      { location: 'issue title', text: issueTitle },
      { location: 'issue body', text: textsOf(sections) },
      // Scrubbed text hides a token inside a replaced path, so the raw goal and incident text are read too.
      { location: 'order goal', text: order.body },
      { location: 'failure', text: incident?.summary ?? '' },
      { location: 'failure log', text: rawFailureLog },
      { location: 'diagnosis', text: incident?.diagnosis ?? '' },
      // A secret in the report or the template stops the whole order from publishing, WIP included.
      { location: 'Builder report', text: rawLastReport },
      { location: 'PR template', text: await templateOf(job) },
    ]);
    if (findings.length > 0) {
      return stop(
        `secret found, nothing pushed or published: ${describeFindings(findings)}`,
      );
    }
    if (deliversOf(job) && !rebase) {
      await pushBranch(job, workspace);
      const draft = await forge.publishPr({
        cwd: workspace.path,
        branch: workspace.branch,
        baseBranch: workspace.baseBranch,
        title,
        body: blocksBody(sections),
        draft: true,
      });
      draftPrUrl = draft.url;
      warnings.push(...draft.warnings);
    }
  } catch (error) {
    warnings.push(`draft PR failed: ${messageOf(error)}`);
  }
  let issueUrl: string | null = null;
  if (deliversOf(job) && job.manifest.git.issues !== false) {
    const issueNumber = order.issueNumber;
    if (issueNumber !== null && issueNumber !== undefined) {
      try {
        const commentBody = redactSecrets(
          blocksBody(
            escalationSections({
              ...facts,
              completed,
              draftPrUrl,
              failureLog,
              lastReport,
              includeWorkOrder: false,
            }),
          ).full,
        );
        await forge.commentIssue(job.repoRoot, issueNumber, commentBody);
        issueUrl = order.issueUrl ?? null;
      } catch (error) {
        warnings.push(`issue comment failed: ${messageOf(error)}`);
      }
      warnings.push(...(await syncIssueStatusLabels(job, 'blocked')));
    } else {
      try {
        const issue = await forge.upsertAndonIssue({
          cwd: job.repoRoot,
          orderSlug: order.slug,
          title: issueTitle,
          body: escalationSections({
            ...facts,
            completed,
            draftPrUrl,
            failureLog,
            lastReport,
            includeWorkOrder: true,
          }),
        });
        issueUrl = issue.url;
        warnings.push(...issue.warnings);
      } catch (error) {
        warnings.push(`andon issue failed: ${messageOf(error)}`);
      }
    }
  }
  const outcome: JobOutcome = {
    kind: 'escalated',
    issueUrl,
    draftPrUrl,
    warning: warnings.length === 0 ? null : warnings.join('; '),
  };
  // The summary is extra: a role or file that cannot be read must not fail the handoff.
  const report =
    rawLastReport ||
    (await ensureWorktree(job)
      .then((workspace) => sourceOf(job, workspace, job.line.deliver.report))
      .catch(() => ''));
  return { outcome, handoff: { report, commit: '' } };
};
