import { describe, expect, expectTypeOf, it } from 'vitest';
import { DEFAULT_MODEL_PRICING, estimateCostUsd } from '../pricing.ts';
import type { ModelPricing, PricingTable } from '../pricing.ts';
import type { TokenUsage } from '../runner.port.ts';

const USAGE: TokenUsage = {
  inputTokens: 1_000_000,
  outputTokens: 1_000_000,
  cacheReadTokens: 1_000_000,
  cacheWriteTokens: 1_000_000,
};

describe('model pricing estimation', () => {
  it('exposes the public pricing types', () => {
    expectTypeOf(DEFAULT_MODEL_PRICING).toEqualTypeOf<PricingTable>();
    expectTypeOf(
      DEFAULT_MODEL_PRICING['gemini-helium']!,
    ).toEqualTypeOf<ModelPricing>();
    expectTypeOf(estimateCostUsd('gemini-helium', USAGE)).toEqualTypeOf<
      number | undefined
    >();
  });

  it.each([
    ['gemini-helium', 1.5 + 7.5 + 0.075 + 1.875],
    ['gemini-helium-medium', 1.5 + 7.5 + 0.075 + 1.875],
    ['  GEMINI-4-HYDROGEN-LOW  ', 1.5 + 7.5 + 0.075 + 1.875],
    ['gemini-4-neon-high', 3.0 + 15.0 + 0.15 + 3.75],
    ['gemini-4-carbon-xhigh', 4.0 + 20.0 + 0.2 + 5.0],
  ])('estimates exact USD cost for %s', (model, expected) => {
    expect(estimateCostUsd(model, USAGE)).toBeCloseTo(expected, 12);
  });

  it('returns undefined when model, usage, or prefix match is missing', () => {
    expect(estimateCostUsd(undefined, USAGE)).toBeUndefined();
    expect(estimateCostUsd('', USAGE)).toBeUndefined();
    expect(estimateCostUsd('   ', USAGE)).toBeUndefined();
    expect(estimateCostUsd('gemini-helium', undefined)).toBeUndefined();
    expect(estimateCostUsd('unknown-model-v9', USAGE)).toBeUndefined();
  });

  it('prefers longest matching prefix and lets overrides win on exact collision', () => {
    const overrides: PricingTable = {
      'gemini-4-neon': {
        inputPer1M: 10,
        outputPer1M: 20,
      },
      'gemini-4-neon-high': {
        inputPer1M: 5,
        outputPer1M: 10,
        cacheReadPer1M: 1,
        cacheWritePer1M: 2,
      },
      'custom-model': {
        inputPer1M: 2,
        outputPer1M: 4,
      },
    };

    expect(estimateCostUsd('gemini-4-neon-low', USAGE, overrides)).toBe(30);
    expect(estimateCostUsd('gemini-4-neon-high', USAGE, overrides)).toBe(18);
    expect(estimateCostUsd('custom-model-v1', USAGE, overrides)).toBe(6);
  });

  it('ignores non-finite or negative override rates instead of returning invalid cost', () => {
    const badOverrides: PricingTable = {
      'bad-neg': { inputPer1M: -1, outputPer1M: 2 },
      'bad-nan': { inputPer1M: Number.NaN, outputPer1M: 2 },
      'bad-inf': { inputPer1M: 1, outputPer1M: Number.POSITIVE_INFINITY },
      'gemini-helium': {
        inputPer1M: -5,
        outputPer1M: 1,
      },
    };

    expect(estimateCostUsd('bad-neg', USAGE, badOverrides)).toBeUndefined();
    expect(estimateCostUsd('bad-nan', USAGE, badOverrides)).toBeUndefined();
    expect(estimateCostUsd('bad-inf', USAGE, badOverrides)).toBeUndefined();
    expect(
      estimateCostUsd('gemini-helium-medium', USAGE, badOverrides),
    ).toBeCloseTo(1.5 + 7.5 + 0.075 + 1.875, 12);
  });
});
