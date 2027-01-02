import { INCIDENT_RESOLUTIONS } from '@repo/contracts/enums';
import type { JobTokenUsage } from '@repo/contracts/jobs.contract';
import type { Section } from './description.ts';
import type {
  AgentRunRow,
  CompletedStation,
  DecisionEntry,
  DeliveryFacts,
  StationRow,
} from './pr-body.ts';

const NONE = '_none_';
const NO_CHECKS = 'No checks ran: nothing was verified automatically.';
const SHORT_SHA = 7;
const NEXT_HEADING = /^#{1,2}\s/m;
const FRONTMATTER_KEYS = 40;

const bulletsOf = (items: readonly string[]): string =>
  items.length === 0 ? NONE : items.map((item) => `- ${item}`).join('\n');

const shortShaOf = (sha: string): string => sha.slice(0, SHORT_SHA);

const formatTokens = (count: number): string =>
  count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count);

const formatDuration = (ms: number): string => {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`;
};

const formatCost = (usd: number): string =>
  usd < 0.01 && usd > 0 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;

const usageSummaryOf = (usage: JobTokenUsage | null): string => {
  if (usage === null) return NONE;
  const parts = [
    `\`${formatTokens(usage.inputTokens)}\` in`,
    `\`${formatTokens(usage.outputTokens)}\` out`,
  ];
  if (usage.cacheReadTokens > 0) {
    parts.push(`\`${formatTokens(usage.cacheReadTokens)}\` cache read`);
  }
  if (usage.cacheWriteTokens > 0) {
    parts.push(`\`${formatTokens(usage.cacheWriteTokens)}\` cache write`);
  }
  return parts.join(', ');
};

export const sectionAfter = (
  objective: string,
  heading: RegExp,
): string | null => {
  const start = heading.exec(objective);
  if (start === null) return null;
  const rest = objective.slice(start.index + start[0].length);
  const next = NEXT_HEADING.exec(rest);
  return (next === null ? rest : rest.slice(0, next.index)).trim() || null;
};

export const firstParagraphOf = (objective: string): string | null =>
  objective
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .find((paragraph) => paragraph !== '' && !paragraph.startsWith('#')) ??
  null;

export const frontmatterValue = (text: string, key: string): string | null => {
  const head = text.split('\n').slice(0, FRONTMATTER_KEYS).join('\n');
  const match = new RegExp(`^${key}:\\s*(.+?)\\s*$`, 'm').exec(head);
  return match === null ? null : (match[1] ?? '').replace(/^"(.*)"$/, '$1');
};

export const verificationOf = (facts: DeliveryFacts): string => {
  const lines = facts.checks.map(
    ({ command, commit }) =>
      `\`${command.replaceAll('`', "'")}\` passed at \`${shortShaOf(commit)}\``,
  );
  const checks =
    lines.length === 0
      ? NO_CHECKS
      : `These checks passed:\n\n${bulletsOf(lines)}`;
  if (facts.audit === null) return checks;
  const verdict = `Audit verdict: pass at \`${shortShaOf(facts.audit.commit)}\``;
  return `${checks}\n\n${verdict}`;
};

export const stationsTable = (stations: readonly StationRow[]): string =>
  [
    '| Station | Status | Attempts |',
    '| :--- | :--- | :--- |',
    ...stations.map(
      (step) => `| ${step.stationId} | ${step.status} | ${step.attemptsUsed} |`,
    ),
  ].join('\n');

export const agentRunsSection = (runs: readonly AgentRunRow[]): string => {
  const rows = runs.map((run, index) => {
    const agent =
      run.runner === null
        ? NONE
        : run.model === null
          ? `\`${run.runner}\``
          : `\`${run.runner}\` / \`${run.model}\``;
    const session = run.session === null ? NONE : `\`${run.session.id}\``;
    const cost = run.costUsd === null ? NONE : `\`${formatCost(run.costUsd)}\``;
    const usage = usageSummaryOf(run.usage);
    const duration =
      run.durationMs === null ? NONE : formatDuration(run.durationMs);
    return `| ${index + 1} | \`${run.stationId}\` (#${run.attempt}) | ${run.status} | ${agent} | ${session} | ${cost} | ${usage} | ${duration} |`;
  });
  const table = [
    '| Step | Station | Status | Agent | Session | Cost | Usage | Duration |',
    '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
    ...rows,
  ].join('\n');
  const costs = runs
    .map((run) => run.costUsd)
    .filter((cost): cost is number => cost !== null);
  const durations = runs
    .map((run) => run.durationMs)
    .filter((ms): ms is number => ms !== null);
  if (costs.length === 0 && durations.length === 0) return table;
  const totalCost =
    costs.length === 0
      ? null
      : `\`${formatCost(costs.reduce((sum, cost) => sum + cost, 0))}\``;
  const totalDuration =
    durations.length === 0
      ? null
      : formatDuration(durations.reduce((sum, ms) => sum + ms, 0));
  const totalLine =
    totalCost !== null && totalDuration !== null
      ? `**Total cost:** ${totalCost} (${totalDuration})`
      : totalCost !== null
        ? `**Total cost:** ${totalCost}`
        : `**Total duration:** ${totalDuration}`;
  return `${table}\n\n${totalLine}`;
};

export const runSummaryLine = (
  stations: readonly StationRow[],
  runs: readonly AgentRunRow[],
): string => {
  const stepCount = stations.length > 0 ? stations.length : runs.length;
  const parts: string[] = [];
  if (stepCount > 0) {
    parts.push(`${stepCount} ${stepCount === 1 ? 'step' : 'steps'}`);
  }
  const durations = runs
    .map((run) => run.durationMs)
    .filter((ms): ms is number => ms !== null);
  if (durations.length > 0) {
    parts.push(formatDuration(durations.reduce((sum, ms) => sum + ms, 0)));
  }
  const costs = runs
    .map((run) => run.costUsd)
    .filter((cost): cost is number => cost !== null);
  if (costs.length > 0) {
    parts.push(formatCost(costs.reduce((sum, cost) => sum + cost, 0)));
  }
  return parts.length === 0 ? '' : `Run: ${parts.join(' | ')}`;
};

export const decisionsOf = (entries: readonly DecisionEntry[]): string =>
  entries
    .map((entry) => {
      const summary = entry.summary ?? NONE;
      return entry.why === null
        ? `- **${summary}**`
        : `- **${summary}** - ${entry.why}`;
    })
    .join('\n');

export const completedText = (completed: readonly CompletedStation[]): string =>
  completed
    .map(({ stationId, subject, changes }) => {
      const head =
        subject === null
          ? `- \`${stationId}\``
          : `- \`${stationId}\`: ${subject}`;
      return changes === ''
        ? head
        : [head, ...changes.split('\n').map((line) => `  ${line}`)].join('\n');
    })
    .join('\n');

export const resumeText = (
  incidentId: string,
  stationId: string | null,
): string => {
  const step = stationId === null ? '' : ` --step ${stationId}`;
  return [
    '- Run on: the genba host of this repo',
    `- Command: \`gc incident resolve ${incidentId} <resolution>${step}\``,
    `- Resolutions: ${INCIDENT_RESOLUTIONS.map((resolution) => `\`${resolution}\``).join(', ')}`,
  ].join('\n');
};

export const present = (section: Section | null): Section[] =>
  section === null ? [] : [section];
