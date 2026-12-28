import type { DashboardTarget } from '../domain/models.ts';

const ARCHIVED_STORAGE_PREFIX = 'genba.dashboard.archived:';

export type ArchivedOrderStorage = {
  load: (target: DashboardTarget) => string[];
  save: (target: DashboardTarget, slugs: readonly string[]) => void;
};

type StorageLike = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

const getLocalStorage = (): StorageLike | null => {
  try {
    const candidate = (globalThis as { localStorage?: StorageLike })
      .localStorage;
    if (
      !candidate ||
      typeof candidate.getItem !== 'function' ||
      typeof candidate.setItem !== 'function'
    ) {
      return null;
    }
    return candidate;
  } catch {
    return null;
  }
};

const normalizeSlugs = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
};

export const archivedStorageKey = (target: DashboardTarget): string =>
  `${ARCHIVED_STORAGE_PREFIX}${JSON.stringify([target.machine ?? null, target.cwd ?? null])}`;

export const createArchivedOrderStorage = (
  isChecking: () => boolean = () => false,
): ArchivedOrderStorage => ({
  load: (target) => {
    if (isChecking()) return [];
    const storage = getLocalStorage();
    if (!storage) return [];
    try {
      const raw = storage.getItem(archivedStorageKey(target));
      if (!raw) return [];
      return normalizeSlugs(JSON.parse(raw));
    } catch {
      return [];
    }
  },
  save: (target, slugs) => {
    if (isChecking()) return;
    const storage = getLocalStorage();
    if (!storage) return;
    try {
      storage.setItem(
        archivedStorageKey(target),
        JSON.stringify(normalizeSlugs(slugs)),
      );
    } catch {
      return;
    }
  },
});
