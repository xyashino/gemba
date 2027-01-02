import type { ForgeProvider, IncidentReason } from '@repo/contracts/enums';
import type { JobSession, JobTokenUsage } from '@repo/contracts/jobs.contract';
import {
  blocksBody,
  bodyOf,
  collapsibleText,
  insertable,
} from './description.ts';
import type { Body, Section } from './description.ts';
import {
  agentRunsSection,
  completedText,
  decisionsOf,
  firstParagraphOf,
  frontmatterValue,
  present,
  resumeText,
  runSummaryLine,
  sectionAfter,
  stationsTable,
  verificationOf,
} from './pr-body-format.ts';
import { DEFAULT_PR_TEMPLATE, templateLayout } from './pr-template.ts';
import type { Field } from './pr-template.ts';

const REASON_TEXT: Record<IncidentReason, string> = {
  step_retries_exhausted: 'the station failed on every allowed attempt',
  operator_blocked: 'the agent reported that it is blocked',
  env_error: 'the environment could not run the station',
  quota_exhausted: 'the agent quota is used up',
  stale_base: 'the base branch is out of date',
};

const FALLBACK_TYPE = 'chore(genba)';
export const WIP_TITLE = /^chore\(genba\): WIP /;
export const BODY_LIMITS: Record<ForgeProvider, number> = {
  github: 65_536,
  gitlab: 131_000,
};
const TRUNCATED_PROMPT = '_Truncated to fit the forge limit._';
const NONE = '_none_';
const WHITESPACE_RUN = /(\s+)/;
// oxlint-disable-next-line no-control-regex
const ANSI_ESCAPE = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const CELL_PATH = /\.cell\/[^\s`]*/g;
const OBJECTIVE_HEADING = /^##\s+Objective\s*$/im;
const ROOT_CAUSE_HEADING = /^#{2,4}\s+root\s+cause\s*$/im;
const SUGGESTED_FIXES_HEADING = /^#{2,4}\s+suggested\s+fixes\s*$/im;
const ANY_SUBHEADING = /^#{1,4}\s/m;
// Split with a capture group: odd parts are URLs, which a handoff keeps.
const URL_PART = /(https?:\/\/[^\s`'"<>()[\]]+)/;
const FILE_URL = /file:\/\/[^\s`'"<>()[\]]*/g;
// Only system roots count: routes, slash commands and closing tags look the same otherwise. A short flag letter before a slash is a flag (`-L/opt/...`), not a relative path; after `<repo>` the slash is repo-relative. Home and root folders share the start, so `pages/home` and `/api/root` stay.
const PATH_START = /(?:(?<=-[A-Za-z])|(?<![\w.~/]|<repo>))/.source;
const HOME_PATH = new RegExp(
  `${PATH_START}\\/(?:home|Users)\\/[^\\s/\`'"]+`,
  'g',
);
const ROOT_PATH = new RegExp(`${PATH_START}\\/root(?=[\\s/\`'"]|$)`, 'gm');
const LOCAL_PATH = new RegExp(
  `${PATH_START}\\/(?:home|Users|root|tmp|var|opt|srv|usr|etc|mnt|media|private|Volumes|nix)(?![\\w.@+%-])(?:\\/[\\w.@+%-]+)*`,
  'g',
);
// A user name is never a path segment or a version tag such as `actions/checkout@v4` or `bun@1.3.0`, but it follows `//` in `ssh://` and `git+ssh://` URLs; a host is a name or an IPv4 address.
const USER_HOST =
  /(?:(?<![\w./@-])|(?<=\/\/))[\w.+-]+@(?:\d{1,3}(?:\.\d{1,3}){3}(?!\d)|[A-Za-z][\w-]*(?:\.[\w-]+)*)/g;

export type CheckRun = { command: string; commit: string };

export type AuditRun = { commit: string; output: string | null };

export type DecisionEntry = {
  path: string;
  summary: string | null;
  why: string | null;
};

export type StationRow = {
  stationId: string;
  status: string;
  attemptsUsed: number;
};

export type AgentRunRow = {
  stationId: string;
  attempt: number;
  status: string;
  runner: string | null;
  model: string | null;
  durationMs: number | null;
  session: JobSession | null;
  costUsd: number | null;
  usage: JobTokenUsage | null;
};

export type PromptEntry = {
  stationId: string;
  text: string;
};

export type DeliveryFacts = {
  title: string;
  objective: string;
  /** commit message body: the list of behaviour changes */
  changes: string;
  decisions: DecisionEntry[];
  report: string;
  checks: CheckRun[];
  /** null when the Line has no audit station */
  audit: AuditRun | null;
  stations: StationRow[];
  agentRuns?: AgentRunRow[];
  compact?: boolean;
};

export type RunRecordFacts = {
  lineName: string;
  prNumber?: number | null;
  prUrl?: string | null;
  stations: readonly StationRow[];
  agentRuns: readonly AgentRunRow[];
  prompts: readonly PromptEntry[];
  report: string;
  audit: AuditRun | null;
};

export type CompletedStation = {
  stationId: string;
  /** subject of the station's checkpoint commit; null when it has none */
  subject: string | null;
  changes: string;
};

export type EscalationFacts = {
  slug: string;
  title: string;
  objective: string;
  reason: IncidentReason | null;
  stationId: string | null;
  summary: string;
  diagnosis: string | null;
  incidentId: string | null;
  /** false for `run --once`: its queue, and so its incident resolution, is gone */
  resumable: boolean;
  completed: readonly CompletedStation[];
  draftPrUrl: string | null;
  includeWorkOrder?: boolean;
  stations?: readonly StationRow[];
  agentRuns?: readonly AgentRunRow[];
  failureLog?: string | null;
  lastReport?: string | null;
};

const scrubPlain = (text: string, repoRoot: string): string =>
  stripCellPaths(
    (repoRoot === '' ? text : text.split(repoRoot).join('<repo>'))
      .replace(FILE_URL, '[local path]')
      .replace(HOME_PATH, '~')
      .replace(ROOT_PATH, '~')
      .replace(LOCAL_PATH, '[local path]')
      .replace(USER_HOST, '[user@host]'),
  );

const byteSize = (text: string): number =>
  new TextEncoder().encode(text).length;

const withFooterLine = (body: Body, footer: string): Body => {
  if (footer === '') return body;
  const suffix = `\n\n${footer}`;
  return {
    full: `${body.full}${suffix}`,
    fit: (budget) =>
      `${body.fit(Math.max(0, budget - byteSize(suffix)))}${suffix}`,
  };
};

const promptBlockOf = (prompt: PromptEntry, limit: number): string => {
  const open = `<details>\n<summary>Prompt: \`${prompt.stationId}\`</summary>\n\n`;
  const close = '\n\n</details>';
  const cleaned = collapsibleText(stripCellPaths(prompt.text.trim()));
  const full = `${open}${cleaned}${close}`;
  if (byteSize(full) <= limit) return full;
  const suffix = `\n\n${TRUNCATED_PROMPT}`;
  const available = Math.max(
    0,
    limit - byteSize(open) - byteSize(close) - byteSize(suffix),
  );
  let slice = cleaned;
  if (byteSize(slice) > available) {
    let low = 0;
    let high = slice.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (byteSize(slice.slice(0, mid)) <= available) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    slice = slice.slice(0, low).trimEnd();
  }
  const inner = slice === '' ? TRUNCATED_PROMPT : `${slice}${suffix}`;
  return `${open}${inner}${close}`;
};

const packBlocks = (blocks: readonly string[], limit: number): string[] => {
  const chunks: string[] = [];
  let current = '';
  for (const block of blocks) {
    const candidate = current === '' ? block : `${current}\n\n${block}`;
    if (byteSize(candidate) <= limit) {
      current = candidate;
    } else {
      if (current !== '') chunks.push(current);
      current = block;
    }
  }
  if (current !== '') chunks.push(current);
  return chunks;
};

const subSectionAfter = (text: string, heading: RegExp): string => {
  const start = heading.exec(text);
  if (start === null) return '';
  const rest = text.slice(start.index + start[0].length);
  const next = ANY_SUBHEADING.exec(rest);
  return (next === null ? rest : rest.slice(0, next.index)).trim();
};

const diagnosisSections = (raw: string): Section[] => {
  const diagnosis = raw.trim();
  if (diagnosis === '') return [];
  const rootCause = subSectionAfter(diagnosis, ROOT_CAUSE_HEADING);
  const suggestedFixes = subSectionAfter(diagnosis, SUGGESTED_FIXES_HEADING);
  if (rootCause === '' && suggestedFixes === '') {
    return [
      {
        heading: 'Diagnosis',
        text: insertable(stripCellPaths(diagnosis)),
        shrink: 6,
      },
    ];
  }
  return [
    ...present(
      rootCause === ''
        ? null
        : {
            heading: 'Diagnosis',
            text: insertable(stripCellPaths(rootCause)),
            shrink: 6,
          },
    ),
    ...present(
      suggestedFixes === ''
        ? null
        : {
            heading: 'Suggested Fixes',
            text: insertable(stripCellPaths(suggestedFixes)),
            shrink: 5,
          },
    ),
  ];
};

// Token by token: a regex over the whole text backtracks quadratically on long words.
export const stripCellPaths = (text: string): string =>
  text
    .split(WHITESPACE_RUN)
    .map((part) =>
      part.includes('.cell/')
        ? part.replace(CELL_PATH, 'genba run file')
        : part,
    )
    .join('');

export const summaryOf = (objective: string, title: string): string =>
  sectionAfter(objective, OBJECTIVE_HEADING) ??
  firstParagraphOf(objective) ??
  title;

export const prTitleOf = (commitText: string, orderTitle: string): string => {
  const subject = commitText.trim().split('\n')[0]?.trim() ?? '';
  return subject === '' ? `${FALLBACK_TYPE}: ${orderTitle}` : subject;
};

export const decisionOf = (path: string, text: string): DecisionEntry => ({
  path,
  summary: frontmatterValue(text, 'summary'),
  why: frontmatterValue(text, 'why'),
});

/** Replaces the repo root, home folders and other absolute local paths, and `user@host`, so a handoff names neither. URLs are kept as written. Colour codes go first: their escape bytes would hide a path from the scrub. */
export const scrubLocalPaths = (text: string, repoRoot: string): string =>
  text
    .replace(ANSI_ESCAPE, '')
    .split(URL_PART)
    .map((part, index) => (index % 2 === 1 ? part : scrubPlain(part, repoRoot)))
    .join('');

export const deliverySections = (
  facts: DeliveryFacts,
  template: string = DEFAULT_PR_TEMPLATE,
): Body => {
  const compact = facts.compact === true;
  const runs = facts.agentRuns ?? [];
  const fields: Field[] = [
    {
      name: 'summary',
      text: insertable(summaryOf(facts.objective, facts.title)),
      shrink: 7,
    },
    {
      name: 'changes',
      text: insertable(facts.changes.trim()),
      shrink: 5,
    },
    {
      name: 'decision',
      text: insertable(decisionsOf(facts.decisions)),
      shrink: 6,
    },
    { name: 'verification', text: verificationOf(facts) },
    {
      name: 'audit_output',
      text: compact ? '' : insertable(facts.audit?.output?.trim() ?? ''),
      shrink: 3,
    },
    {
      name: 'work_order',
      text: compact ? '' : insertable(`# ${facts.title}\n\n${facts.objective}`),
      shrink: 1,
    },
    {
      name: 'builder_report',
      text: compact ? '' : insertable(stripCellPaths(facts.report.trim())),
      shrink: 2,
    },
    {
      name: 'stations',
      text:
        compact || facts.stations.length === 0
          ? ''
          : stationsTable(facts.stations),
      shrink: 4,
    },
    {
      name: 'agent_runs',
      text: compact || runs.length === 0 ? '' : agentRunsSection(runs),
      shrink: 2,
    },
  ];
  const body = bodyOf(fields, templateLayout(template));
  return compact
    ? withFooterLine(body, runSummaryLine(facts.stations, runs))
    : body;
};

export const runRecordComments = (
  facts: RunRecordFacts,
  limit: number = BODY_LIMITS.github,
): string[] => {
  const summaryFooter = runSummaryLine(facts.stations, facts.agentRuns);
  const metaLines = [`- Line: \`${facts.lineName}\``];
  if (facts.prNumber !== null && facts.prNumber !== undefined) {
    metaLines.push(
      facts.prUrl
        ? `- PR: [#${facts.prNumber}](${facts.prUrl})`
        : `- PR: #${facts.prNumber}`,
    );
  }
  if (summaryFooter !== '') {
    metaLines.push(`- ${summaryFooter}`);
  }
  const reportText = facts.report.trim();
  const auditText = facts.audit?.output?.trim() ?? '';
  const summarySections: Section[] = [
    { heading: 'Genba run record', text: metaLines.join('\n') },
    ...present(
      facts.stations.length === 0
        ? null
        : {
            heading: 'Stations',
            text: stationsTable(facts.stations),
            shrink: 4,
          },
    ),
    ...present(
      facts.agentRuns.length === 0
        ? null
        : {
            heading: 'Agent runs',
            text: agentRunsSection(facts.agentRuns),
            shrink: 3,
          },
    ),
    ...present(
      reportText === ''
        ? null
        : {
            heading: 'Builder report',
            details: 'Builder report',
            text: collapsibleText(stripCellPaths(reportText)),
            shrink: 2,
          },
    ),
    ...present(
      auditText === ''
        ? null
        : {
            heading: 'Audit output',
            details: 'Audit output',
            text: collapsibleText(stripCellPaths(auditText)),
            shrink: 1,
          },
    ),
  ];
  const promptBlocks = facts.prompts
    .filter((prompt) => prompt.text.trim() !== '')
    .map((prompt) => promptBlockOf(prompt, limit));
  const summaryBody = blocksBody(summarySections);
  const combined = [summaryBody.full, ...promptBlocks].join('\n\n');
  if (byteSize(combined) <= limit) return [combined];
  const firstComment = summaryBody.fit(limit);
  if (promptBlocks.length === 0) return [firstComment];
  const header = `## Genba run record (prompts)\n\n- Line: \`${facts.lineName}\``;
  const promptLimit = Math.max(0, limit - byteSize(header) - 2);
  const fittedPrompts = facts.prompts
    .filter((prompt) => prompt.text.trim() !== '')
    .map((prompt) => promptBlockOf(prompt, promptLimit));
  return [
    firstComment,
    ...packBlocks(fittedPrompts, promptLimit).map(
      (chunk) => `${header}\n\n${chunk}`,
    ),
  ];
};

export const escalationSections = (facts: EscalationFacts): Section[] => {
  const includeWorkOrder = facts.includeWorkOrder ?? true;
  const stations = facts.stations ?? [];
  const agentRuns = facts.agentRuns ?? [];
  const failureLog = facts.failureLog?.trim() ?? '';
  const lastReport = facts.lastReport?.trim() ?? '';
  const reason =
    facts.reason === null
      ? 'unknown'
      : `${REASON_TEXT[facts.reason]} (\`${facts.reason}\`)`;
  const completed = completedText(facts.completed);
  return [
    {
      heading: `genba stopped on order \`${facts.slug}\``,
      text: [
        `- Reason: ${reason}`,
        `- Station: \`${facts.stationId ?? 'unknown'}\``,
        ...(facts.incidentId === null
          ? []
          : [`- Incident: \`${facts.incidentId}\``]),
      ].join('\n'),
    },
    ...present(
      includeWorkOrder
        ? {
            heading: 'Work Order',
            text: insertable(facts.objective.trim() || facts.title),
            shrink: 2,
          }
        : null,
    ),
    ...present(
      stations.length === 0
        ? null
        : {
            heading: 'Stations',
            text: stationsTable(stations),
            shrink: 4,
          },
    ),
    ...present(
      agentRuns.length === 0
        ? null
        : {
            heading: 'Agent Runs',
            text: agentRunsSection(agentRuns),
            shrink: 2,
          },
    ),
    ...present(
      completed === ''
        ? null
        : {
            heading: 'Completed',
            text: insertable(completed),
            shrink: 1,
          },
    ),
    {
      heading: 'Failure',
      text: insertable(facts.summary.trim() || NONE),
      shrink: 7,
    },
    ...present(
      failureLog === ''
        ? null
        : {
            heading: 'Failure Log',
            details: 'Failure log',
            text: insertable(stripCellPaths(failureLog)),
            shrink: 1,
          },
    ),
    ...present(
      lastReport === ''
        ? null
        : {
            heading: 'Last Report',
            details: 'Last report',
            text: insertable(stripCellPaths(lastReport)),
            shrink: 1,
          },
    ),
    ...diagnosisSections(facts.diagnosis ?? ''),
    ...present(
      facts.resumable && facts.incidentId !== null
        ? {
            heading: 'Resume',
            text: resumeText(facts.incidentId, facts.stationId),
          }
        : null,
    ),
    ...present(
      facts.draftPrUrl === null
        ? null
        : { heading: '', text: `Draft PR: ${facts.draftPrUrl}` },
    ),
  ];
};
