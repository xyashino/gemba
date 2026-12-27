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

const usageLineOf = (
  usage: JobTokenUsage | null,
  durationMs: number | null,
): string | null => {
  const parts: string[] = [];
  if (usage !== null) {
    parts.push(`\`${formatTokens(usage.inputTokens)}\` in`);
    parts.push(`\`${formatTokens(usage.outputTokens)}\` out`);
    if (usage.cacheReadTokens > 0) {
      parts.push(`\`${formatTokens(usage.cacheReadTokens)}\` cache read`);
    }
    if (usage.cacheWriteTokens > 0) {
      parts.push(`\`${formatTokens(usage.cacheWriteTokens)}\` cache write`);
    }
  }
  const duration =
    durationMs === null ? null : `(${formatDuration(durationMs)})`;
  if (parts.length === 0 && duration === null) return null;
  if (parts.length === 0) return duration;
  return duration === null
    ? parts.join(', ')
    : `${parts.join(', ')} ${duration}`;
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

export const agentRunsSection = (runs: readonly AgentRunRow[]): string =>
  runs
    .map((run, index) => {
      const agentLabel =
        run.runner === null
          ? NONE
          : run.model === null
            ? `\`${run.runner}\``
            : `\`${run.runner}\` / \`${run.model}\``;
      const lines = [
        `### Step ${index + 1} - \`${run.stationId}\` (attempt ${run.attempt}, ${run.status})`,
        `- **Agent:** ${agentLabel}`,
      ];
      if (run.session !== null) {
        lines.push('- **Session:**');
        lines.push(`  - **ID:** \`${run.session.id}\``);
        if (run.session.url !== undefined) {
          lines.push(`  - **URL:** ${run.session.url}`);
        }
        if (run.session.command !== undefined) {
          lines.push(`  - **Command:** \`${run.session.command}\``);
        }
      }
      if (run.costUsd !== null) {
        lines.push(`- **Cost:** \`${formatCost(run.costUsd)}\``);
      }
      const usageLine = usageLineOf(run.usage, run.durationMs);
      if (usageLine !== null) {
        lines.push(`- **Usage:** ${usageLine}`);
      }
      return lines.join('\n');
    })
    .join('\n\n');

export const decisionsOf = (entries: readonly DecisionEntry[]): string =>
  entries
    .map(
      (entry) =>
        `- \`${entry.path}\`\n  - ${entry.summary ?? NONE}\n  - why: ${entry.why ?? NONE}`,
    )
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
    `- Command: \`genba incident resolve ${incidentId} <resolution>${step}\``,
    `- Resolutions: ${INCIDENT_RESOLUTIONS.map((resolution) => `\`${resolution}\``).join(', ')}`,
  ].join('\n');
};

export const present = (section: Section | null): Section[] =>
  section === null ? [] : [section];
