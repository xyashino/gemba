const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const SCP_REMOTE_RE = /^(?:[^@]+@)?([^:/]+):(.+)$/;
const DOT_GIT_RE = /\.git$/i;
const TRAILING_SLASHES_RE = /\/+$/;
const LEADING_SLASHES_RE = /^\/+/;
const LOCAL_PREFIX = 'local:';

export type CanonicalOrderKeyInput = {
  repoKey: string;
  prNumber?: number | null;
  issueNumber?: number | null;
  slug: string;
};

const cleanRepoPath = (path: string): string =>
  path
    .replace(LEADING_SLASHES_RE, '')
    .replace(TRAILING_SLASHES_RE, '')
    .replace(DOT_GIT_RE, '')
    .replace(TRAILING_SLASHES_RE, '')
    .toLowerCase();

const normalizeFallbackName = (
  fallbackProjectName: string | null | undefined,
): string | null => {
  if (typeof fallbackProjectName !== 'string') return null;
  const trimmed = fallbackProjectName.trim().toLowerCase();
  if (trimmed.length === 0) return null;
  return `${LOCAL_PREFIX}${trimmed}`;
};

export const normalizeRepoKey = (
  remoteUrl: string | null | undefined,
  fallbackProjectName?: string | null,
): string | null => {
  if (typeof remoteUrl === 'string') {
    const trimmed = remoteUrl.trim();
    if (trimmed.length > 0) {
      let host = '';
      let path = '';
      if (SCHEME_RE.test(trimmed)) {
        try {
          const parsed = new URL(trimmed);
          host = parsed.hostname.toLowerCase();
          path = parsed.pathname;
        } catch {
          return normalizeFallbackName(fallbackProjectName);
        }
      } else {
        const match = SCP_REMOTE_RE.exec(trimmed);
        if (match && match[1] && match[2]) {
          host = match[1].toLowerCase();
          path = match[2];
        }
      }
      const cleaned = cleanRepoPath(path);
      if (host.length > 0 && cleaned.length > 0) {
        return `${host}/${cleaned}`;
      }
    }
  }
  return normalizeFallbackName(fallbackProjectName);
};

export const prCanonicalKey = (repoKey: string, prNumber: number): string =>
  `${repoKey}#pr:${prNumber}`;

export const issueCanonicalKey = (
  repoKey: string,
  issueNumber: number,
): string => `${repoKey}#issue:${issueNumber}`;

export const orderCanonicalKey = (repoKey: string, slug: string): string =>
  `${repoKey}#slug:${slug}`;

export const resolveCanonicalOrderKey = (
  input: CanonicalOrderKeyInput,
): string => {
  if (typeof input.prNumber === 'number' && input.prNumber > 0) {
    return prCanonicalKey(input.repoKey, input.prNumber);
  }
  if (typeof input.issueNumber === 'number' && input.issueNumber > 0) {
    return issueCanonicalKey(input.repoKey, input.issueNumber);
  }
  return orderCanonicalKey(input.repoKey, input.slug);
};
