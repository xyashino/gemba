import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type {
  ParseOutputContext,
  RunnerReport,
  TokenUsage,
} from './runner.port.ts';
import { jsonLinesOf } from './json-lines.ts';
import { estimateCostUsd } from './pricing.ts';
import { parseModelLines, promptFor } from './runner.ts';
import type { CommandSpec, RunnerAdapter } from './runner.ts';

const BINARY = 'agy';
const CONVERSATION_RE = /agy\s+--conversation(?:=|\s+)([A-Za-z0-9_-]+)/;
const SESSION_ID_RE = /^[A-Za-z0-9_-]+$/;
const count = z.number().int().min(0);
const transcriptEntrySchema = z.object({
  type: z.literal('PLANNER_RESPONSE'),
  created_at: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  input_tokens: count,
  output_tokens: count,
  cache_read_tokens: count.optional(),
  cache_write_tokens: count.optional(),
});
const usageSchema = z.object({
  input_tokens: count,
  output_tokens: count,
  cache_read_tokens: count.optional(),
  cache_read_input_tokens: count.optional(),
  cache_write_tokens: count.optional(),
  cache_creation_input_tokens: count.optional(),
});
const resultSchema = z.object({
  conversation_id: z.string().min(1).optional(),
  conversationId: z.string().min(1).optional(),
  session_id: z.string().min(1).optional(),
  total_cost_usd: z.number().min(0).optional(),
  cost_usd: z.number().min(0).optional(),
  usage: usageSchema.optional(),
});

const modelArgs = ({ model }: CommandSpec): string[] =>
  model === undefined ? [] : ['--model', model];

const transcriptUsageOf = (
  sessionId: string,
  context?: ParseOutputContext,
): { usage: TokenUsage; model?: string } | undefined => {
  if (!SESSION_ID_RE.test(sessionId)) return undefined;
  const baseDir =
    context?.appDataDir ?? join(homedir(), '.gemini', 'antigravity-cli');
  const transcriptPath = join(
    baseDir,
    'brain',
    sessionId,
    '.system_generated',
    'logs',
    'transcript.jsonl',
  );
  let text: string;
  try {
    text = readFileSync(transcriptPath, 'utf8');
  } catch {
    return undefined;
  }
  const sinceMs =
    context?.sinceIso !== undefined ? Date.parse(context.sinceIso) : undefined;
  const hasSince = sinceMs !== undefined && Number.isFinite(sinceMs);
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let matched = 0;
  let model: string | undefined;
  for (const line of jsonLinesOf(text)) {
    const parsed = transcriptEntrySchema.safeParse(line);
    if (!parsed.success) continue;
    const entry = parsed.data;
    if (hasSince) {
      const createdMs =
        entry.created_at !== undefined ? Date.parse(entry.created_at) : NaN;
      if (!Number.isFinite(createdMs) || createdMs < sinceMs) continue;
    }
    inputTokens += entry.input_tokens;
    outputTokens += entry.output_tokens;
    cacheReadTokens += entry.cache_read_tokens ?? 0;
    cacheWriteTokens += entry.cache_write_tokens ?? 0;
    if (entry.model !== undefined) model = entry.model;
    matched += 1;
  }
  if (matched === 0) return undefined;
  return {
    usage: { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens },
    ...(model !== undefined ? { model } : {}),
  };
};

const parseOutput = (
  log: string,
  context?: ParseOutputContext,
): RunnerReport => {
  const report: RunnerReport = {};
  let sessionId: string | undefined;
  let transcriptModel: string | undefined;
  for (const line of jsonLinesOf(log).reverse()) {
    const parsed = resultSchema.safeParse(line);
    if (!parsed.success) continue;
    const data = parsed.data;
    const id = data.conversation_id ?? data.conversationId ?? data.session_id;
    if (id !== undefined && sessionId === undefined) sessionId = id;
    if (data.usage !== undefined && report.usage === undefined) {
      report.usage = {
        inputTokens: data.usage.input_tokens,
        outputTokens: data.usage.output_tokens,
        cacheReadTokens:
          data.usage.cache_read_tokens ??
          data.usage.cache_read_input_tokens ??
          0,
        cacheWriteTokens:
          data.usage.cache_write_tokens ??
          data.usage.cache_creation_input_tokens ??
          0,
      };
    }
    const cost = data.total_cost_usd ?? data.cost_usd;
    if (cost !== undefined && report.costUsd === undefined) {
      report.costUsd = cost;
    }
  }
  sessionId ??= context?.sessionId ?? CONVERSATION_RE.exec(log)?.[1];
  if (sessionId !== undefined) {
    report.session = {
      id: sessionId,
      command: `${BINARY} --conversation=${sessionId}`,
    };
    if (report.usage === undefined) {
      const transcript = transcriptUsageOf(sessionId, context);
      if (transcript !== undefined) {
        report.usage = transcript.usage;
        transcriptModel = transcript.model;
      }
    }
  }
  if (report.costUsd === undefined && report.usage !== undefined) {
    const estimated = estimateCostUsd(
      transcriptModel ?? context?.model,
      report.usage,
      context?.pricing,
    );
    if (estimated !== undefined) report.costUsd = estimated;
  }
  return report;
};

export const antigravityRunner: RunnerAdapter = {
  name: 'antigravity',
  binary: BINARY,
  // `--mode plan` stops every shell call, so `genba operator` cannot run; `--sandbox` blocks nothing extra
  restrictsReadMode: false,
  authEnv: ['GOOGLE_*', 'GEMINI_*', 'ANTIGRAVITY_*'],
  buildInteractiveCommand: (spec) => [
    BINARY,
    '--new-project',
    '--mode',
    'auto',
    '--dangerously-skip-permissions',
    ...modelArgs(spec),
    '-i',
    promptFor(spec.promptFile),
  ],
  buildHeadlessCommand: (spec) => [
    BINARY,
    '--new-project',
    '--mode',
    'auto',
    '--dangerously-skip-permissions',
    '--output-format',
    'json',
    ...modelArgs(spec),
    '-p',
    promptFor(spec.promptFile),
  ],
  buildModelsCommand: () => [BINARY, 'models'],
  parseModels: (stdout) => parseModelLines(stdout),
  estimatesCost: true,
  parseOutput,
};
