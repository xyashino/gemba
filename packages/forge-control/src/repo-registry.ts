import { normalizeRepoKey } from '@repo/fleet/domain/canonical-key';
import type { RepoBinding } from './types.ts';

export type RepoRegistry = {
  register(binding: RepoBinding): void;
  resolve(repoKey: string): RepoBinding | null;
  list(): RepoBinding[];
  remove(repoKey: string): boolean;
};

const canonicalKeyOf = (raw: string): string => {
  const normalized = normalizeRepoKey(raw);
  if (normalized !== null && !normalized.startsWith('local:')) {
    return normalized;
  }
  return raw.trim().toLowerCase();
};

const bindingKeyOf = (binding: RepoBinding): string => {
  const normalized = normalizeRepoKey(binding.remoteUrl);
  if (normalized !== null && !normalized.startsWith('local:')) {
    return normalized;
  }
  return canonicalKeyOf(binding.repoKey);
};

export const createRepoRegistry = (
  initial: readonly RepoBinding[] = [],
): RepoRegistry => {
  const byKey = new Map<string, RepoBinding>();
  const register = (binding: RepoBinding): void => {
    const key = bindingKeyOf(binding);
    byKey.set(key, { ...binding, repoKey: key });
    const explicitKey = canonicalKeyOf(binding.repoKey);
    if (explicitKey !== key) {
      byKey.set(explicitKey, { ...binding, repoKey: key });
    }
  };
  for (const binding of initial) {
    register(binding);
  }
  return {
    register,
    resolve: (repoKey) => byKey.get(canonicalKeyOf(repoKey)) ?? null,
    list: () => {
      const seen = new Set<string>();
      const out: RepoBinding[] = [];
      for (const binding of byKey.values()) {
        if (seen.has(binding.repoKey)) continue;
        seen.add(binding.repoKey);
        out.push(binding);
      }
      return out;
    },
    remove: (repoKey) => {
      const key = canonicalKeyOf(repoKey);
      const existing = byKey.get(key);
      if (existing === undefined) return false;
      for (const [entryKey, binding] of byKey.entries()) {
        if (binding.repoKey === existing.repoKey) {
          byKey.delete(entryKey);
        }
      }
      return true;
    },
  };
};
