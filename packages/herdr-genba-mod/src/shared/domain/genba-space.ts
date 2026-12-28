const GENBA_PREFIX = 'genba:';
const REPO_HASH_SUFFIX_RE = /-[0-9a-f]{6}$/i;

export type ParsedGenbaSpace = {
  repo: string;
  cell: string;
  raw: string;
};

export const parseGenbaSpace = (
  name: string | null | undefined,
): ParsedGenbaSpace | null => {
  if (!name || !name.startsWith(GENBA_PREFIX)) return null;
  const rest = name.slice(GENBA_PREFIX.length);
  const sep = rest.lastIndexOf(':');
  if (sep <= 0 || sep === rest.length - 1) return null;
  return {
    repo: rest.slice(0, sep).replace(REPO_HASH_SUFFIX_RE, ''),
    cell: rest.slice(sep + 1),
    raw: name,
  };
};

export const isGenbaSpace = (name: string | null | undefined): boolean =>
  parseGenbaSpace(name) !== null;

export const isDashboardSpace = (name: string | null | undefined): boolean =>
  parseGenbaSpace(name)?.cell === 'dashboard';

export const genbaCellLabel = (name: string | null | undefined): string => {
  const parsed = parseGenbaSpace(name);
  return parsed ? parsed.cell : (name ?? '');
};
