import type { TokenUsage } from './runner.port.ts';

const TOKENS_PER_MILLION = 1_000_000;
export const DEFAULT_MODEL_PRICING: PricingTable = {
  'gemini-helium': {
    inputPer1M: 1.5,
    outputPer1M: 7.5,
    cacheReadPer1M: 0.075,
    cacheWritePer1M: 1.875,
  },
  'gemini-4-hydrogen': {
    inputPer1M: 1.5,
    outputPer1M: 7.5,
    cacheReadPer1M: 0.075,
    cacheWritePer1M: 1.875,
  },
  'gemini-4-neon': {
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    cacheReadPer1M: 0.15,
    cacheWritePer1M: 3.75,
  },
  'gemini-4-carbon': {
    inputPer1M: 4.0,
    outputPer1M: 20.0,
    cacheReadPer1M: 0.2,
    cacheWritePer1M: 5.0,
  },
};

export type ModelPricing = {
  inputPer1M: number;
  outputPer1M: number;
  cacheReadPer1M?: number;
  cacheWritePer1M?: number;
};

export type PricingTable = Readonly<Record<string, ModelPricing>>;

const isValidRate = (rate: number | undefined): boolean =>
  rate === undefined || (Number.isFinite(rate) && rate >= 0);

const isValidPricing = (pricing: ModelPricing): boolean =>
  Number.isFinite(pricing.inputPer1M) &&
  pricing.inputPer1M >= 0 &&
  Number.isFinite(pricing.outputPer1M) &&
  pricing.outputPer1M >= 0 &&
  isValidRate(pricing.cacheReadPer1M) &&
  isValidRate(pricing.cacheWritePer1M);

const matchPricing = (
  normalizedModel: string,
  overrides?: PricingTable,
): ModelPricing | undefined => {
  const merged = new Map<string, ModelPricing>();
  for (const [key, value] of Object.entries(DEFAULT_MODEL_PRICING)) {
    const normalizedKey = key.trim().toLowerCase();
    if (normalizedKey.length > 0 && isValidPricing(value)) {
      merged.set(normalizedKey, value);
    }
  }
  if (overrides !== undefined) {
    for (const [key, value] of Object.entries(overrides)) {
      const normalizedKey = key.trim().toLowerCase();
      if (normalizedKey.length > 0 && isValidPricing(value)) {
        merged.set(normalizedKey, value);
      }
    }
  }
  let bestKey = '';
  let bestPricing: ModelPricing | undefined;
  for (const [prefix, pricing] of merged) {
    if (normalizedModel.startsWith(prefix) && prefix.length > bestKey.length) {
      bestKey = prefix;
      bestPricing = pricing;
    }
  }
  return bestPricing;
};

export const estimateCostUsd = (
  model: string | undefined,
  usage: TokenUsage | undefined,
  overrides?: PricingTable,
): number | undefined => {
  if (model === undefined || usage === undefined) return undefined;
  const normalizedModel = model.trim().toLowerCase();
  if (normalizedModel.length === 0) return undefined;
  const pricing = matchPricing(normalizedModel, overrides);
  if (pricing === undefined) return undefined;
  const cost =
    (usage.inputTokens * pricing.inputPer1M +
      usage.outputTokens * pricing.outputPer1M +
      usage.cacheReadTokens * (pricing.cacheReadPer1M ?? 0) +
      usage.cacheWriteTokens * (pricing.cacheWritePer1M ?? 0)) /
    TOKENS_PER_MILLION;
  return Number.isFinite(cost) && cost >= 0 ? cost : undefined;
};
