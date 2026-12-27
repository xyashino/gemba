import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CELLS_DIR,
  crashPathOf,
  isCellId,
  timelinePathOf,
} from '@repo/line/cells';
import { parseTimelineLine, matchesFilter } from '@repo/line/timeline';
import type { TimelineEntry, TimelineFilter } from '@repo/line/timeline';
import { listSorted } from '../fs.ts';

const linesOf = (path: string): string[] => {
  try {
    return readFileSync(path, 'utf8').split('\n').filter(Boolean);
  } catch {
    // The Cell may be removed between the listing and the read.
    return [];
  }
};

export const timelineReader = (
  root: string,
  filter: TimelineFilter,
): (() => Promise<TimelineEntry[]>) => {
  let seen = new Set<string>();
  return async () => {
    const cellsDir = join(root, CELLS_DIR);
    if (!existsSync(cellsDir)) return [];
    const cells = listSorted(cellsDir).filter(isCellId);
    const lines = cells
      .flatMap((cellId) => [crashPathOf(cellId), timelinePathOf(cellId)])
      .flatMap((path) => linesOf(join(root, path)));
    const fresh = lines.filter((line) => !seen.has(line));
    const entries = fresh
      .map(parseTimelineLine)
      .filter((entry) => entry !== null);
    // A line still being written does not parse yet, so it is not remembered.
    seen = new Set(lines.filter((line) => parseTimelineLine(line) !== null));
    return entries
      .filter((entry) => matchesFilter(entry, filter))
      .sort((a, b) => a.at.localeCompare(b.at));
  };
};
