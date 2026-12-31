import fastLine from './lines/fast.yml' with { type: 'text' };
import featureLine from './lines/feature.yml' with { type: 'text' };
import memoryConsolidateLine from './lines/memory-consolidate.yml' with { type: 'text' };
import rebaseLine from './lines/rebase.yml' with { type: 'text' };
import standardLine from './lines/standard.yml' with { type: 'text' };

export const BUILTIN_LINES = {
  fast: fastLine,
  standard: standardLine,
  feature: featureLine,
  'memory-consolidate': memoryConsolidateLine,
  rebase: rebaseLine,
} as const;

export type BuiltinLineName = keyof typeof BUILTIN_LINES;
